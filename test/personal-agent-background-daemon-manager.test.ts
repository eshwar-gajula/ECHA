import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { ChildProcess } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PersonalAgentBackgroundDaemonManager } from '../src/personal-agent-background-daemon-manager.js';
import { Store } from '../src/storage.js';

function fakeChild(pid: number): { child: ChildProcess; crash(): void; failToSpawn(): void } {
  const events = new EventEmitter();
  let exitCode: number | null = null;
  let signalCode: NodeJS.Signals | null = null;
  const child = {
    pid,
    once: events.once.bind(events),
    unref() { return this; },
    kill(signal?: NodeJS.Signals | null) {
      signalCode = signal ?? 'SIGTERM';
      events.emit('exit', null, signalCode);
      return true;
    },
    get exitCode() { return exitCode; },
    get signalCode() { return signalCode; }
  } as unknown as ChildProcess;
  return {
    child,
    crash() {
      exitCode = 1;
      events.emit('exit', 1, null);
    },
    failToSpawn() {
      exitCode = -1;
      events.emit('error', new Error('simulated spawn failure'));
    }
  };
}

test('daemon child crash quarantines its active task and waits for explicit retry', async () => {
  const store = new Store(':memory:');
  let launches = 0;
  const instanceIds: string[] = [];
  const children: Array<ReturnType<typeof fakeChild>> = [];
  const manager = new PersonalAgentBackgroundDaemonManager(store, () => {
    launches++;
    const instanceId = randomUUID();
    const pid = 20_000 + launches;
    assert.equal(store.tryAcquirePersonalAgentDaemon(instanceId, pid), true);
    instanceIds.push(instanceId);
    const process = fakeChild(pid);
    children.push(process);
    return process.child;
  });

  try {
    const project = store.createProject('Daemon crash recovery');
    const agent = store.createPersonalAgent(project.id, { name: 'Local helper', goal: 'Run only authorized work' });
    const task = store.createPersonalAgentTask(project.id, agent.id, 'Perform one authorized external action');
    store.setPersonalAgentTaskBackgroundAllowed(project.id, agent.id, task.id, true);

    assert.equal((await manager.setEnabled(true)).running, true);
    const lease = store.claimTaskRunLease(project.id, task.id, { background: true, backgroundInstanceId: instanceIds.at(-1) });
    assert.ok(lease);
    const effect = store.claimToolEffect(project.id, task.id, 'fixture.externalWrite', 'a'.repeat(64), 'write-once');
    assert.equal(effect.state, 'pending');
    assert.ok(store.claimToolEffectOutboxDispatch(effect.id, 'fake-daemon-child'));

    children[0]!.crash();

    assert.equal(store.getPersonalAgentDaemonStatus().running, false);
    assert.equal(store.getPersonalAgentDaemonStatus().errorCode, 'BACKGROUND_DAEMON_PROCESS_EXITED');
    assert.equal(store.getTask(project.id, task.id)?.state, 'blocked', 'an interrupted task is blocked immediately after the exact child exits');
    assert.equal(store.getToolEffect(task.id, 'write-once')?.state, 'uncertain', 'a pending side effect is quarantined for review');
    assert.equal(store.getToolEffectOutbox(effect.id)?.state, 'uncertain', 'a started outbox dispatch is never replayed');
    assert.equal(store.getToolEffectOutbox(effect.id)?.deliveryAttempts, 1);
    assert.deepEqual(store.getPersonalAgentDaemonStatus().activeTaskId, null);
    assert.deepEqual(store.listAuthorizedBackgroundTasks(), [], 'the failed task cannot be picked up by another daemon');
    assert.equal(store.claimToolEffect(project.id, task.id, 'fixture.externalWrite', 'a'.repeat(64), 'write-once').state, 'uncertain',
      'the idempotency key resolves to the quarantined effect instead of creating a new side effect');

    const automaticStart = await manager.startIfEnabled();
    assert.equal(automaticStart.errorCode, 'BACKGROUND_DAEMON_PROCESS_EXITED');
    assert.equal(launches, 1, 'a persisted process failure suppresses automatic relaunch');
    await new Promise(resolve => setTimeout(resolve, 3_200));
    assert.equal(launches, 1, 'the manager monitor also waits for an explicit retry after a persisted child-exit error');

    const explicitRetry = await manager.setEnabled(true);
    assert.equal(explicitRetry.running, true);
    assert.equal(explicitRetry.errorCode, null);
    assert.equal(launches, 2, 'an explicit user retry starts a fresh child');
    assert.equal(store.getTask(project.id, task.id)?.state, 'blocked', 'retry does not un-block or replay the interrupted task');
    assert.deepEqual(store.listAuthorizedBackgroundTasks(), []);
  } finally {
    manager.dispose();
    const activeInstance = instanceIds.at(-1);
    if (activeInstance) store.releasePersonalAgentDaemon(activeInstance);
    children.at(-1)?.crash();
    store.close();
  }
});

test('manager startup preserves a persisted daemon error until explicit retry', async () => {
  const store = new Store(':memory:');
  store.setPersonalAgentDaemonEnabled(true);
  store.recordPersonalAgentDaemonStartupError('PERSISTED_START_FAILURE');
  let launches = 0;
  let activeInstance: string | undefined;
  let child: ReturnType<typeof fakeChild> | undefined;
  const manager = new PersonalAgentBackgroundDaemonManager(store, () => {
    launches++;
    activeInstance = randomUUID();
    const pid = 21_000 + launches;
    assert.equal(store.tryAcquirePersonalAgentDaemon(activeInstance, pid), true);
    child = fakeChild(pid);
    return child.child;
  });

  try {
    const startup = await manager.startIfEnabled();
    assert.equal(startup.errorCode, 'PERSISTED_START_FAILURE');
    assert.equal(launches, 0, 'API startup does not retry a persisted daemon failure on its own');

    const retry = await manager.setEnabled(true);
    assert.equal(retry.running, true);
    assert.equal(retry.errorCode, null);
    assert.equal(launches, 1);
  } finally {
    manager.dispose();
    if (activeInstance) store.releasePersonalAgentDaemon(activeInstance);
    child?.crash();
    store.close();
  }
});

test('disabling during startup cancels the pending wait without persisting a startup failure', async () => {
  const store = new Store(':memory:');
  const child = fakeChild(24_001);
  const manager = new PersonalAgentBackgroundDaemonManager(store, () => child.child, 100);
  try {
    const starting = manager.setEnabled(true);
    const stopped = await manager.setEnabled(false);
    assert.equal(stopped.enabled, false);
    assert.equal((await starting).enabled, false);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(manager.status().errorCode, null);
    assert.equal(child.child.signalCode, 'SIGTERM');
  } finally { manager.dispose(); store.close(); }
});

test('daemon child exit still reconciles its task when the active lease row is already missing', async () => {
  const store = new Store(':memory:');
  const instanceId = randomUUID();
  const pid = 21_501;
  let child: ReturnType<typeof fakeChild> | undefined;
  const manager = new PersonalAgentBackgroundDaemonManager(store, () => {
    assert.equal(store.tryAcquirePersonalAgentDaemon(instanceId, pid), true);
    child = fakeChild(pid);
    return child.child;
  });

  try {
    const project = store.createProject('Missing daemon task lease');
    const agent = store.createPersonalAgent(project.id, { name: 'Local helper', goal: 'Quarantine interrupted effects' });
    const task = store.createPersonalAgentTask(project.id, agent.id, 'Do not repeat an uncertain effect');
    store.setPersonalAgentTaskBackgroundAllowed(project.id, agent.id, task.id, true);
    await manager.setEnabled(true);
    assert.ok(store.claimTaskRunLease(project.id, task.id, { background: true, backgroundInstanceId: instanceId }));
    const effect = store.claimToolEffect(project.id, task.id, 'fixture.externalWrite', 'c'.repeat(64), 'missing-task-lease');
    assert.ok(store.claimToolEffectOutboxDispatch(effect.id, 'fake-daemon-child'));
    store.db.prepare('DELETE FROM task_run_leases WHERE project_id=? AND task_id=?').run(project.id, task.id);

    child!.crash();

    assert.equal(store.getTask(project.id, task.id)?.state, 'blocked');
    assert.equal(store.getToolEffect(task.id, 'missing-task-lease')?.state, 'uncertain');
  } finally {
    manager.dispose();
    store.releasePersonalAgentDaemon(instanceId);
    store.close();
  }
});

test('an expired daemon lease quarantines its active task before a replacement can run', async () => {
  const store = new Store(':memory:');
  const oldInstanceId = randomUUID();
  assert.equal(store.setPersonalAgentDaemonEnabled(true).enabled, true);
  assert.equal(store.tryAcquirePersonalAgentDaemon(oldInstanceId, 22_001), true);
  const project = store.createProject('Expired daemon lease');
  const agent = store.createPersonalAgent(project.id, { name: 'Local helper', goal: 'Do not replay uncertain effects' });
  const task = store.createPersonalAgentTask(project.id, agent.id, 'Perform one action before the daemon lease expires');
  store.setPersonalAgentTaskBackgroundAllowed(project.id, agent.id, task.id, true);
  const taskLease = store.claimTaskRunLease(project.id, task.id, { background: true, backgroundInstanceId: oldInstanceId });
  assert.ok(taskLease);
  assert.ok(Date.parse(store.db.prepare('SELECT expires_at AS expiresAt FROM task_run_leases WHERE task_id=?').get(task.id)?.expiresAt) > Date.now(),
    'the task run lease is still live while the shorter daemon lease expires');
  const effect = store.claimToolEffect(project.id, task.id, 'fixture.externalWrite', 'b'.repeat(64), 'write-before-crash');
  assert.ok(store.claimToolEffectOutboxDispatch(effect.id, 'fake-daemon-child'));
  store.db.prepare('UPDATE personal_agent_daemon_runtime SET lease_expires_at=? WHERE id=1')
    .run(new Date(Date.now() - 1_000).toISOString());

  let launches = 0;
  let activeInstance: string | undefined;
  let child: ReturnType<typeof fakeChild> | undefined;
  const manager = new PersonalAgentBackgroundDaemonManager(store, () => {
    launches++;
    activeInstance = randomUUID();
    const pid = 22_100 + launches;
    assert.equal(store.tryAcquirePersonalAgentDaemon(activeInstance, pid), true);
    child = fakeChild(pid);
    return child.child;
  });

  try {
    const startup = await manager.startIfEnabled();
    assert.equal(startup.running, false);
    assert.equal(startup.errorCode, 'BACKGROUND_DAEMON_LEASE_EXPIRED');
    assert.equal(launches, 0, 'replacement does not start before interrupted work is made safe');
    assert.equal(store.getTask(project.id, task.id)?.state, 'blocked');
    assert.equal(store.getToolEffect(task.id, 'write-before-crash')?.state, 'uncertain');
    assert.deepEqual(store.listAuthorizedBackgroundTasks(), []);

    assert.equal((await manager.setEnabled(true)).running, true, 'a deliberate retry can start a fresh daemon after review');
    assert.equal(launches, 1);
    assert.equal(store.getTask(project.id, task.id)?.state, 'blocked');
    assert.equal(store.getToolEffect(task.id, 'write-before-crash')?.state, 'uncertain');
  } finally {
    manager.dispose();
    if (activeInstance) store.releasePersonalAgentDaemon(activeInstance);
    child?.crash();
    store.close();
  }
});

test('real daemon child termination blocks its exact active task without replay', async () => {
  const temporaryDirectory = mkdtempSync(join(tmpdir(), 'echa-daemon-crash-'));
  const databasePath = join(temporaryDirectory, 'state.sqlite');
  const externalPath = join(temporaryDirectory, 'external-effect.txt');
  const store = new Store(databasePath);
  let child: ChildProcess | undefined;
  let childError = '';
  const instanceId = randomUUID();
  const manager = new PersonalAgentBackgroundDaemonManager(store, () => {
    const testEnvironment: NodeJS.ProcessEnv = {
      SystemRoot: process.env.SystemRoot,
      SYSTEMROOT: process.env.SYSTEMROOT,
      WINDIR: process.env.WINDIR,
      TEMP: tmpdir(),
      TMP: tmpdir(),
      PATH: process.env.PATH ?? process.env.Path,
      Path: process.env.Path ?? process.env.PATH,
      ECHA_CRASH_TEST_DATABASE: databasePath,
      ECHA_CRASH_TEST_INSTANCE: instanceId,
      ECHA_CRASH_TEST_PROJECT: projectId,
      ECHA_CRASH_TEST_TASK: taskId,
      ECHA_CRASH_TEST_EXTERNAL_FILE: externalPath
    };
    child = spawn(process.execPath, ['--import', 'tsx', resolve('test/fixtures/personal-agent-daemon-crash-worker.ts')], {
      cwd: process.cwd(), env: testEnvironment, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true
    });
    child.stderr?.on('data', (chunk: Buffer) => { childError = (childError + chunk.toString('utf8')).slice(0, 2_048); });
    return child;
  }, 45_000);

  const project = store.createProject('Real daemon child crash');
  const projectId = project.id;
  const agent = store.createPersonalAgent(project.id, { name: 'Crash worker fixture', goal: 'Never replay an uncertain action' });
  const task = store.createPersonalAgentTask(project.id, agent.id, 'Perform one journaled external effect');
  const taskId = task.id;
  store.setPersonalAgentTaskBackgroundAllowed(project.id, agent.id, task.id, true);

  try {
    try { await manager.setEnabled(true); }
    catch (error) { throw new Error(`Fixture daemon startup failed: ${error instanceof Error ? error.message : 'unknown'}; ${childError}`); }
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const status = store.getPersonalAgentDaemonStatus();
      const effect = store.getToolEffect(task.id, 'real-child-crash-effect');
      const outbox = effect ? store.getToolEffectOutbox(effect.id) : undefined;
      if (status.activeTaskId === task.id && store.getTask(project.id, task.id)?.state === 'running' &&
          effect?.state === 'pending' && outbox?.state === 'dispatching' && existsSync(externalPath)) break;
      await new Promise(resolvePromise => setTimeout(resolvePromise, 30));
    }

    assert.equal(store.getPersonalAgentDaemonStatus().activeTaskId, task.id, 'the actual child claimed the exact authorized task');
    assert.equal(store.getToolEffect(task.id, 'real-child-crash-effect')?.state, 'pending', 'the actual child journaled a pending effect before termination');
    const pendingEffect = store.getToolEffect(task.id, 'real-child-crash-effect')!;
    assert.equal(store.getToolEffectOutbox(pendingEffect.id)?.state, 'dispatching');
    assert.equal(store.getToolEffectOutbox(pendingEffect.id)?.deliveryAttempts, 1);
    assert.equal(readFileSync(externalPath, 'utf8'), 'executed\n', 'the external file effect occurred before process termination');
    assert.ok(child && child.exitCode === null && child.signalCode === null, 'the operating-system child process is still running before the crash');
    assert.equal(child.kill('SIGKILL'), true, 'the test terminates the real child without asking it to stop gracefully');

    const failedDeadline = Date.now() + 5_000;
    while (Date.now() < failedDeadline && store.getPersonalAgentDaemonStatus().errorCode !== 'BACKGROUND_DAEMON_PROCESS_EXITED') {
      await new Promise(resolvePromise => setTimeout(resolvePromise, 30));
    }
    assert.equal(store.getPersonalAgentDaemonStatus().errorCode, 'BACKGROUND_DAEMON_PROCESS_EXITED');
    assert.equal(store.getTask(project.id, task.id)?.state, 'blocked');
    assert.equal(store.getToolEffect(task.id, 'real-child-crash-effect')?.state, 'uncertain');
    assert.equal(store.getToolEffectOutbox(pendingEffect.id)?.state, 'uncertain');
    assert.equal(store.claimToolEffect(project.id, task.id, 'fixture.externalWrite', 'd'.repeat(64), 'real-child-crash-effect').state, 'uncertain');
    assert.equal(store.claimToolEffectOutboxDispatch(pendingEffect.id, 'retry-worker'), undefined);
    assert.equal(readFileSync(externalPath, 'utf8'), 'executed\n', 'neither reconciliation nor a same-key retry replays the file write');
    assert.deepEqual(store.listAuthorizedBackgroundTasks(), []);
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    const exitDeadline = Date.now() + 2_000;
    while (child && child.exitCode === null && child.signalCode === null && Date.now() < exitDeadline) {
      await new Promise(resolvePromise => setTimeout(resolvePromise, 25));
    }
    manager.dispose();
    store.close();
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
});

test('daemon lifecycle callbacks contain transient database failures for monitor and process events', async () => {
  const store = new Store(':memory:');
  const instanceId = randomUUID();
  const pid = 23_501;
  let child: ReturnType<typeof fakeChild> | undefined;
  const manager = new PersonalAgentBackgroundDaemonManager(store, () => {
    assert.equal(store.tryAcquirePersonalAgentDaemon(instanceId, pid), true);
    child = fakeChild(pid);
    return child.child;
  });
  const originalEnabled = store.personalAgentDaemonEnabled.bind(store);
  const originalStartupError = store.recordPersonalAgentDaemonStartupError.bind(store);

  try {
    assert.equal((await manager.setEnabled(true)).running, true);
    store.personalAgentDaemonEnabled = () => { throw new Error('simulated transient SQLite failure'); };
    assert.doesNotThrow(() => child!.crash(), 'child exit handling leaves the durable lease for later recovery');
    store.personalAgentDaemonEnabled = originalEnabled;
    store.recordPersonalAgentDaemonStartupError = () => { throw new Error('simulated transient SQLite failure'); };
    assert.doesNotThrow(() => child!.failToSpawn(), 'child error handling cannot crash the API process');
  } finally {
    store.personalAgentDaemonEnabled = originalEnabled;
    store.recordPersonalAgentDaemonStartupError = originalStartupError;
    manager.dispose();
    store.releasePersonalAgentDaemon(instanceId);
    store.close();
  }
});
