import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { PersonalAgentBackgroundDaemon } from '../src/personal-agent-background-daemon.js';
import { personalAgentDaemonEnvironment } from '../src/personal-agent-background-daemon-manager.js';
import { Store } from '../src/storage.js';
import { LocalDiagnostics } from '../src/local-diagnostics.js';

const token = randomUUID();
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

test('background daemon API is authenticated and rejects malformed or unavailable enable requests', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  try {
    assert.equal((await app.request('/v1/system/background-daemon')).status, 401);
    assert.equal((await app.request('/v1/system/background-daemon', { headers })).status, 200);
    assert.deepEqual(await (await app.request('/v1/system/background-daemon', { headers })).json(), {
      enabled: false, running: false, activeTaskId: null, activeProjectId: null,
      lastHeartbeatAt: null, errorCode: null, authorizedQueuedTasks: 0
    });
    assert.equal((await app.request('/v1/system/background-daemon', {
      method: 'PUT', headers, body: JSON.stringify({ enabled: true })
    })).status, 503, 'enabling requires an installed worker launcher');
    assert.equal((await app.request('/v1/system/background-daemon', {
      method: 'PUT', headers, body: JSON.stringify({ enabled: false, extra: true })
    })).status, 400);
    const openapi = await (await app.request('/v1/openapi.json', { headers })).json() as { paths: Record<string, Record<string, unknown>> };
    assert.ok(openapi.paths['/v1/system/background-daemon']?.get);
    assert.ok(openapi.paths['/v1/system/background-daemon']?.put);
    assert.ok(openapi.paths['/v1/projects/{projectId}/personal-agents/{agentId}/tasks/{taskId}/background']?.patch);
  } finally { app.dispose(); store.close(); }
});

test('per-task background grants require an authenticated local-only queued task', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Background grants');
  const local = store.createPersonalAgent(project.id, { name: 'Local helper', goal: 'Work in local mode' });
  const task = store.createPersonalAgentTask(project.id, local.id, 'Review one saved task');
  const cloud = store.createPersonalAgent(project.id, { name: 'Cloud helper', goal: 'Use an explicit cloud route', privacy: 'cloud-assisted' });
  const cloudTask = store.createPersonalAgentTask(project.id, cloud.id, 'Stay out of background processing');
  const app = createApi(store, token);
  const grantUrl = `/v1/projects/${project.id}/personal-agents/${local.id}/tasks/${task.id}/background`;
  try {
    assert.equal((await app.request(grantUrl, { method: 'PATCH', body: JSON.stringify({ allowed: true }) })).status, 401);
    assert.equal((await app.request(grantUrl, { method: 'PATCH', headers, body: JSON.stringify({ allowed: true, broad: true }) })).status, 400);
    const grant = await app.request(grantUrl, { method: 'PATCH', headers, body: JSON.stringify({ allowed: true }) });
    assert.equal(grant.status, 200);
    assert.equal((await grant.json() as { task: { personalAgentBackgroundAllowed: boolean } }).task.personalAgentBackgroundAllowed, true);
    assert.equal(store.claimTaskRunLease(project.id, task.id, { background: true }), undefined,
      'a stored grant does not bypass global opt-in or the live daemon lease');

    assert.throws(() => store.setPersonalAgentTaskBackgroundAllowed(project.id, cloud.id, cloudTask.id, true), /BACKGROUND_LOCAL_ONLY_REQUIRED/);
    const otherProject = store.createProject('Different project');
    assert.equal((await app.request(`/v1/projects/${otherProject.id}/personal-agents/${local.id}/tasks/${task.id}/background`, {
      method: 'PATCH', headers, body: JSON.stringify({ allowed: true })
    })).status, 404);
  } finally { app.dispose(); store.close(); }
});

test('background claims are fenced by the daemon lease and revocation is visible across stores', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-background-daemon-lease-'));
  const path = join(directory, 'store.db');
  let worker: Store | undefined = new Store(path);
  let observer: Store | undefined;
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = worker.createProject('Lease fencing');
    const agent = worker.createPersonalAgent(project.id, { name: 'Local helper', goal: 'Only run an authorized task' });
    const task = worker.createPersonalAgentTask(project.id, agent.id, 'Do one local task');
    worker.setPersonalAgentTaskBackgroundAllowed(project.id, agent.id, task.id, true);
    worker.setPersonalAgentDaemonEnabled(true);
    assert.deepEqual(worker.listAuthorizedBackgroundTasks().map(item => ({ projectId: item.projectId, taskId: item.taskId })),
      [{ projectId: project.id, taskId: task.id }]);
    const paused = worker.transitionTask(project.id, task.id, task.revision, 'paused');
    assert.deepEqual(worker.listAuthorizedBackgroundTasks(), [], 'a granted but paused task is absent from daemon dispatch');
    assert.equal(worker.claimTaskRunLease(project.id, task.id, { background: true }), undefined,
      'background exact-task claims cannot bypass a persisted pause');
    const resumed = worker.transitionTask(project.id, task.id, paused.revision, 'queued');
    assert.equal(resumed.state, 'queued');
    assert.deepEqual(worker.listAuthorizedBackgroundTasks().map(item => ({ projectId: item.projectId, taskId: item.taskId })),
      [{ projectId: project.id, taskId: task.id }], 'resuming the task restores its existing explicit grant');
    assert.equal(worker.claimTaskRunLease(project.id, task.id, { background: true }), undefined);
    const instanceId = randomUUID();
    assert.equal(worker.tryAcquirePersonalAgentDaemon(instanceId, process.pid), true);
    assert.equal(worker.tryAcquirePersonalAgentDaemon(randomUUID(), process.pid), false);
    assert.equal(worker.claimTaskRunLease(project.id, task.id, { background: true, backgroundInstanceId: randomUUID() }), undefined);
    const claim = worker.claimTaskRunLease(project.id, task.id, { background: true, backgroundInstanceId: instanceId });
    assert.ok(claim);
    assert.equal(worker.getPersonalAgentDaemonStatus().activeTaskId, task.id);
    assert.equal(worker.getPersonalAgentDaemonStatus().activeProjectId, project.id);

    observer = new Store(path);
    app = createApi(observer, token);
    const response = await app.request(`/v1/projects/${project.id}/personal-agents/${agent.id}/tasks/${task.id}/background`, {
      method: 'PATCH', headers, body: JSON.stringify({ allowed: false })
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json() as { cancellationRequested: boolean }).cancellationRequested, true,
      'revoking an active detached task reports cancellation through its durable authorization record');
    assert.equal(observer.getPersonalAgentTaskBackgroundPolicy(project.id, task.id).authorized, false);
    assert.equal(worker.releaseTaskRunLease(project.id, task.id, claim.leaseId), true);
    assert.equal(worker.getPersonalAgentDaemonStatus().activeTaskId, null);
    worker.releasePersonalAgentDaemon(instanceId);
  } finally {
    app?.dispose(); observer?.close(); worker?.close(); rmSync(directory, { recursive: true, force: true });
  }
});

test('daemon stop, failure, and stale-startup cleanup clear active task identity', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Daemon identity cleanup');
    const agent = store.createPersonalAgent(project.id, { name: 'Local helper', goal: 'Keep task identity accurate' });
    const task = store.createPersonalAgentTask(project.id, agent.id, 'Run while daemon exits');
    store.setPersonalAgentTaskBackgroundAllowed(project.id, agent.id, task.id, true);
    store.setPersonalAgentDaemonEnabled(true);
    const instanceId = randomUUID();
    assert.equal(store.tryAcquirePersonalAgentDaemon(instanceId, process.pid), true);
    const claim = store.claimTaskRunLease(project.id, task.id, { background: true, backgroundInstanceId: instanceId });
    assert.ok(claim);

    store.releasePersonalAgentDaemon(instanceId);
    const stopped = store.getPersonalAgentDaemonStatus();
    assert.equal(stopped.running, false);
    assert.equal(stopped.activeTaskId, null);
    assert.equal(stopped.activeProjectId, null);
    assert.equal(store.releaseTaskRunLease(project.id, task.id, claim.leaseId), false);
    assert.equal(store.getTask(project.id, task.id)?.state, 'blocked');

    const second = store.createPersonalAgentTask(project.id, agent.id, 'Run before daemon failure');
    store.setPersonalAgentTaskBackgroundAllowed(project.id, agent.id, second.id, true);
    const failedInstance = randomUUID();
    assert.equal(store.tryAcquirePersonalAgentDaemon(failedInstance, process.pid), true);
    assert.ok(store.claimTaskRunLease(project.id, second.id, { background: true, backgroundInstanceId: failedInstance }));
    store.failPersonalAgentDaemon(failedInstance, 'TEST_DAEMON_FAILURE');
    const failedStatus = store.getPersonalAgentDaemonStatus();
    assert.equal(failedStatus.running, false);
    assert.equal(failedStatus.activeTaskId, null);
    assert.equal(failedStatus.activeProjectId, null);
    assert.equal(failedStatus.errorCode, 'TEST_DAEMON_FAILURE');

    store.db.prepare(`UPDATE personal_agent_daemon_runtime SET active_project_id=?,active_task_id=?,active_lease_id=? WHERE id=1`)
      .run(project.id, task.id, randomUUID());
    store.recordPersonalAgentDaemonStartupError('TEST_STARTUP_FAILURE');
    const startupFailure = store.getPersonalAgentDaemonStatus();
    assert.equal(startupFailure.activeTaskId, null);
    assert.equal(startupFailure.activeProjectId, null);
  } finally { store.close(); }
});

test('expired or disabled daemon cannot renew, take over, or claim work with a stale identity', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Daemon lease fencing');
    const agent = store.createPersonalAgent(project.id, { name: 'Local helper', goal: 'Preserve safe ownership' });
    const task = store.createPersonalAgentTask(project.id, agent.id, 'Run once');
    store.setPersonalAgentTaskBackgroundAllowed(project.id, agent.id, task.id, true);
    store.setPersonalAgentDaemonEnabled(true);
    const old = randomUUID(), replacement = randomUUID();
    assert.ok(store.tryAcquirePersonalAgentDaemon(old, process.pid));
    assert.ok(store.heartbeatPersonalAgentDaemon(old));
    store.db.prepare('UPDATE personal_agent_daemon_runtime SET lease_expires_at=? WHERE id=1').run(new Date(Date.now() - 1000).toISOString());
    assert.equal(store.heartbeatPersonalAgentDaemon(old), false, 'an expired lease cannot be revived');
    assert.equal(store.tryAcquirePersonalAgentDaemon(replacement, process.pid), false, 'recovery must run first');
    assert.ok(store.recoverExpiredPersonalAgentDaemonLease());
    assert.ok(store.tryAcquirePersonalAgentDaemon(replacement, process.pid));
    assert.equal(store.claimTaskRunLease(project.id, task.id, { background: true, backgroundInstanceId: old }), undefined);
    const claim = store.claimTaskRunLease(project.id, task.id, { background: true, backgroundInstanceId: replacement });
    assert.ok(claim);
    assert.ok(store.ownsPersonalAgentDaemonTask(replacement, project.id, task.id, claim.leaseId));
    assert.equal(store.ownsPersonalAgentDaemonTask(old, project.id, task.id, claim.leaseId), false);
    store.releasePersonalAgentDaemon(old);
    assert.ok(store.ownsPersonalAgentDaemonTask(replacement, project.id, task.id, claim.leaseId));
    store.setPersonalAgentDaemonEnabled(false);
    assert.equal(store.heartbeatPersonalAgentDaemon(replacement), false);
    assert.equal(store.ownsPersonalAgentDaemonTask(replacement, project.id, task.id, claim.leaseId), false);
    store.releasePersonalAgentDaemon(replacement);
    assert.equal(store.getTask(project.id, task.id)?.state, 'blocked');
    assert.equal(store.ownsPersonalAgentDaemonTask(replacement, project.id, task.id, claim.leaseId), false);
  } finally { store.close(); }
});

test('permission revocation cancels detached inference and never requeues its side effects', { timeout: 30_000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-background-revocation-'));
  const path = join(directory, 'store.db');
  let worker: Store | undefined = new Store(path);
  let observer: Store | undefined;
  let app: ReturnType<typeof createApi> | undefined;
  let daemon: PersonalAgentBackgroundDaemon | undefined;
  let run: Promise<void> | undefined;
  const controller = new AbortController();
  try {
    const project = worker.createProject('Durable background revocation');
    const agent = worker.createPersonalAgent(project.id, { name: 'Local helper', goal: 'Stop as soon as permission is removed' });
    const task = worker.createPersonalAgentTask(project.id, agent.id, 'Wait for revocation while inference is active');
    worker.setPersonalAgentTaskBackgroundAllowed(project.id, agent.id, task.id, true);
    worker.setPersonalAgentDaemonEnabled(true);
    let signalModelStarted!: () => void;
    const modelStarted = new Promise<void>(resolve => { signalModelStarted = resolve; });
    let signalAborted!: () => void;
    const requestAborted = new Promise<void>(resolve => { signalAborted = resolve; });
    let providerCalls = 0;
    const registry = new ModelRegistry([{ id: 'ollama', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }], (async (input, init) => {
      if (String(input).endsWith('/api/show')) return Response.json({ capabilities: ['completion', 'tools'] });
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
      providerCalls++;
      signalModelStarted();
      return await new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) { reject(new Error('Expected the local provider request to be cancellable')); return; }
        if (signal.aborted) { signalAborted(); reject(signal.reason); return; }
        signal.addEventListener('abort', () => { signalAborted(); reject(signal.reason); }, { once: true });
      });
    }) as typeof fetch);
    daemon = new PersonalAgentBackgroundDaemon(worker, new Harness(worker, registry), { pollIntervalMs: 100, heartbeatIntervalMs: 100 });
    run = daemon.run(controller.signal);
    await modelStarted;

    observer = new Store(path);
    app = createApi(observer, token);
    const response = await app.request(`/v1/projects/${project.id}/personal-agents/${agent.id}/tasks/${task.id}/background`, {
      method: 'PATCH', headers, body: JSON.stringify({ allowed: false })
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json() as { cancellationRequested: boolean }).cancellationRequested, true);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([requestAborted, new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Background provider did not stop after permission revocation')), 3_000);
      })]);
    } finally { if (timeout) clearTimeout(timeout); }

    const deadline = Date.now() + 2_000;
    while (Date.now() < deadline && worker.getTask(project.id, task.id)?.state === 'running') await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(worker.getTask(project.id, task.id)?.state, 'cancelled');
    assert.equal(providerCalls, 1, 'revocation cannot replay the task against another provider or after cancellation');
    while (Date.now() < deadline && worker.getPersonalAgentDaemonStatus().activeTaskId !== null) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(worker.getPersonalAgentDaemonStatus().activeTaskId, null);
    controller.abort();
  } finally {
    controller.abort();
    app?.dispose(); observer?.close();
    await daemon?.stop().catch(() => {});
    await run?.catch(() => {});
    worker?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('revoking background permission does not cancel an ordinary foreground personal-agent task', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Foreground authorization');
  const agent = store.createPersonalAgent(project.id, { name: 'Local helper', goal: 'Keep the saved task local' });
  const task = store.createPersonalAgentTask(project.id, agent.id, 'A foreground task with optional background permission');
  store.setPersonalAgentTaskBackgroundAllowed(project.id, agent.id, task.id, true);
  const foregroundClaim = store.claimTaskRunLease(project.id, task.id);
  assert.ok(foregroundClaim);
  let cancelCalls = 0;
  const harness = { cancel: () => { cancelCalls++; return true; }, isBackgroundTaskActive: () => false } as unknown as Harness;
  const app = createApi(store, token, undefined, undefined, harness);
  try {
    const response = await app.request(`/v1/projects/${project.id}/personal-agents/${agent.id}/tasks/${task.id}/background`, {
      method: 'PATCH', headers, body: JSON.stringify({ allowed: false })
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json() as { cancellationRequested: boolean }).cancellationRequested, false);
    assert.equal(cancelCalls, 0);
  } finally {
    app.dispose();
    if (foregroundClaim) store.releaseTaskRunLease(project.id, task.id, foregroundClaim.leaseId);
    store.close();
  }
});

test('background worker environment omits cloud credentials and rejects remote Ollama URLs', () => {
  const child = personalAgentDaemonEnvironment({
    PATH: 'C:\\Windows\\System32', ECHA_OLLAMA_URL: 'http://127.0.0.1:11434', ECHA_LOCAL_MODEL_CAPABILITIES: '{"local":{}}',
    ECHA_OLLAMA_NATIVE_OPTIONS: '1', ECHA_OLLAMA_CONTEXT_TOKENS: '4096', ECHA_OLLAMA_CPU_FALLBACK: 'invalid',
    ECHA_LOCAL_INFERENCE_COORDINATOR_DB: join(process.cwd(), '.data', 'inference.db'),
    ECHA_API_TOKEN: 'never copied', ECHA_OPENAI_API_KEY: 'never copied', ECHA_MCP_CONFIG: 'never copied',
    ECHA_CODEX_HOME: 'never copied', ECHA_WORKSPACE_ROOT: 'never copied'
  }, '.data/private.db');
  assert.equal(child.ECHA_DB_PATH, join(process.cwd(), '.data', 'private.db'));
  assert.equal(child.ECHA_OLLAMA_URL, 'http://127.0.0.1:11434');
  assert.equal(child.ECHA_LOCAL_MODEL_CAPABILITIES, '{"local":{}}');
  assert.equal(child.ECHA_OLLAMA_NATIVE_OPTIONS, '1');
  assert.equal(child.ECHA_OLLAMA_CONTEXT_TOKENS, '4096');
  assert.equal(child.ECHA_OLLAMA_CPU_FALLBACK, undefined);
  assert.equal(child.ECHA_LOCAL_INFERENCE_COORDINATOR_DB, join(process.cwd(), '.data', 'inference.db'));
  assert.equal(child.ECHA_API_TOKEN, undefined);
  assert.equal(child.ECHA_OPENAI_API_KEY, undefined);
  assert.equal(child.ECHA_MCP_CONFIG, undefined);
  assert.equal(child.ECHA_CODEX_HOME, undefined);
  assert.equal(child.ECHA_WORKSPACE_ROOT, undefined);
  assert.throws(() => personalAgentDaemonEnvironment({ ECHA_OLLAMA_URL: 'https://remote.example/v1' }, '.data/private.db'),
    /BACKGROUND_OLLAMA_URL_MUST_BE_LOOPBACK/);
  assert.throws(() => personalAgentDaemonEnvironment({ ECHA_LOCAL_INFERENCE_COORDINATOR_DB: 'relative.db' }, '.data/private.db'),
    /INVALID_LOCAL_COORDINATOR_OPTIONS/);
});

test('daemon runs a granted task only through a local provider and records observable events', { timeout: 8_000 }, async () => {
  const store = new Store(':memory:');
  const controller = new AbortController();
  let daemon: PersonalAgentBackgroundDaemon | undefined;
  let run: Promise<void> | undefined;
  try {
    const project = store.createProject('Local daemon integration');
    const agent = store.createPersonalAgent(project.id, { name: 'Local helper', goal: 'Complete one queued local task' });
    const task = store.createPersonalAgentTask(project.id, agent.id, 'Finish one locally authorized task');
    store.setPersonalAgentTaskBackgroundAllowed(project.id, agent.id, task.id, true);
    store.setPersonalAgentDaemonEnabled(true);
    const diagnostics = new LocalDiagnostics();
    diagnostics.setEnabled(true);
    const registry = new ModelRegistry([{ id: 'ollama', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }], (async input => {
      const url = String(input);
      if (url.endsWith('/api/show')) return Response.json({ capabilities: ['completion', 'tools'] });
      if (url.endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
      assert.match(url, /^http:\/\/127\.0\.0\.1:11434\//);
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
        name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'Completed using the local background worker.' })
      } }] } }] });
    }) as typeof fetch, { diagnostics });
    const harness = new Harness(store, registry);
    daemon = new PersonalAgentBackgroundDaemon(store, harness, { pollIntervalMs: 100, heartbeatIntervalMs: 100, diagnostics });
    run = daemon.run(controller.signal);
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline && store.getTask(project.id, task.id)?.state !== 'verifying') {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.equal(store.getTask(project.id, task.id)?.state, 'verifying');
    assert.deepEqual(store.recentEvents(project.id)?.map(event => event.type).filter(type => type.startsWith('personal-agent.background-')),
      ['personal-agent.background-authorized', 'personal-agent.background-started', 'personal-agent.background-stopped']);
    const cleanupDeadline = Date.now() + 1_000;
    while (Date.now() < cleanupDeadline && store.getPersonalAgentDaemonStatus().activeTaskId !== null) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(store.getPersonalAgentDaemonStatus().activeTaskId, null);
    while (Date.now() < cleanupDeadline && !diagnostics.snapshot().events.some(event => event.operation === 'queue.process')) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const spans = diagnostics.snapshot().events;
    assert.ok(spans.some(event => event.operation === 'queue.process' && event.outcome === 'blocked'));
    assert.ok(spans.some(event => event.operation === 'worker.execute' && event.outcome === 'blocked'));
    assert.ok(spans.some(event => event.operation === 'model.chat' && event.outcome === 'ok'));
    assert.equal(new Set(spans.map(event => event.traceId)).size, 1);
    assert.doesNotMatch(JSON.stringify(spans), /Finish one locally|Local helper|local-model/);
  } finally {
    controller.abort();
    await daemon?.stop().catch(() => {});
    await run?.catch(() => {});
    store.close();
  }
});
