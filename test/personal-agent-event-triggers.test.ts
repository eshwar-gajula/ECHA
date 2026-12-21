import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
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
import { Store } from '../src/storage.js';

const token = randomUUID();
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

function triggerInput(options: Partial<{
  eventType: 'task.failed' | 'task.blocked'; objective: string; backgroundAllowed: boolean;
  notificationsEnabled: boolean; quietHours: { start: string; end: string; timeZone: string } | null;
}> = {}) {
  return {
    eventType: options.eventType ?? 'task.failed',
    objective: options.objective ?? 'Review the failed work and prepare a recovery recommendation.',
    backgroundAllowed: options.backgroundAllowed ?? false,
    notificationsEnabled: options.notificationsEnabled ?? true,
    quietHours: options.quietHours ?? null
  };
}

function enableDaemon(store: Store): string {
  store.setPersonalAgentDaemonEnabled(true);
  const instanceId = randomUUID();
  assert.equal(store.tryAcquirePersonalAgentDaemon(instanceId, process.pid), true);
  return instanceId;
}

function createFailure(store: Store, projectId: string, objective: string, nextState: 'failed' | 'blocked' = 'failed') {
  const task = store.createTask(projectId, objective);
  const claim = store.claimNextTaskLease(projectId);
  assert.equal(claim?.task.id, task.id);
  return store.transitionTask(projectId, task.id, claim!.task.revision, nextState);
}

test('notification settings reconcile pending fires without replaying suppressed notices', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Notification settings'), other = store.createProject('Other settings');
    const agent = store.createPersonalAgent(project.id, { name: 'Monitor', goal: 'Review failures' });
    const trigger = store.createPersonalAgentEventTrigger(project.id, agent.id, triggerInput(), 'settings').trigger;
    createFailure(store, project.id, 'Failed source');
    const owner = enableDaemon(store);
    assert.equal(store.processPersonalAgentEventTriggers(owner), 1);
    const app = createApi(store, token);
    const url = `/v1/projects/${project.id}/personal-agents/${agent.id}/event-triggers/${trigger.id}`;
    const patch = (path: string, body: unknown) => app.request(path, { method: 'PATCH', headers, body: JSON.stringify(body) });
    const off = { notificationsEnabled: false, quietHours: null };
    assert.equal((await patch(url.replace(project.id, other.id), off)).status, 404);
    assert.equal((await patch(url, { ...off, extra: true })).status, 400);
    assert.equal((await patch(url, { notificationsEnabled: true, quietHours: { start: '22:00', end: '07:00', timeZone: 'Mars/Olympus' } })).status, 400);
    assert.equal((await patch(url, { notificationsEnabled: true, quietHours: { start: '07:00', end: '07:00', timeZone: 'UTC' } })).status, 400);
    assert.equal((await patch(url, off)).status, 200);
    assert.equal(store.listPersonalAgentTriggerFires(project.id, agent.id, trigger.id)?.fires[0]?.notificationState, 'suppressed');
    assert.equal((await patch(url, { notificationsEnabled: true, quietHours: { start: '22:00', end: '07:00', timeZone: 'UTC' } })).status, 200);
    assert.equal(store.listPersonalAgentTriggerFires(project.id, agent.id, trigger.id)?.fires[0]?.notificationState, 'suppressed');
    const followUp = store.getTask(project.id, store.listPersonalAgentTriggerFires(project.id, agent.id, trigger.id)!.fires[0]!.taskId)!;
    store.transitionTask(project.id, followUp.id, followUp.revision, 'cancelled');
    createFailure(store, project.id, 'Second failed source');
    assert.equal(store.processPersonalAgentEventTriggers(owner), 1);
    assert.equal((await patch(url, { notificationsEnabled: true, quietHours: null })).status, 200);
    const fires = store.listPersonalAgentTriggerFires(project.id, agent.id, trigger.id)!.fires;
    assert.equal(fires[0]?.notificationState, 'pending');
    assert.ok(fires[0]?.notificationDueAt);
    assert.equal(fires[1]?.notificationState, 'suppressed');
    store.disablePersonalAgentEventTrigger(project.id, agent.id, trigger.id);
    assert.equal((await patch(url, off)).status, 409);
    store.releasePersonalAgentDaemon(owner);
  } finally { store.close(); }
});

test('trigger history is authenticated, scoped and paginated with source and follow-up links', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Trigger history'), other = store.createProject('Other');
    const agent = store.createPersonalAgent(project.id, { name: 'Monitor', goal: 'Review failures' });
    const trigger = store.createPersonalAgentEventTrigger(project.id, agent.id, triggerInput(), 'history').trigger;
    for (let i = 0; i < 30; i++) createFailure(store, project.id, `Failed source ${i}`);
    const owner = enableDaemon(store);
    for (let i = 0; i < 10; i++) store.processPersonalAgentEventTriggers(owner);
    const app = createApi(store, token);
    const url = `/v1/projects/${project.id}/personal-agents/${agent.id}/event-triggers/${trigger.id}/fires`;
    assert.equal((await app.request(url)).status, 401);
    assert.equal((await app.request(url.replace(project.id, other.id), { headers })).status, 404);
    assert.equal((await app.request(`${url}?before=0`, { headers })).status, 400);
    assert.equal((await app.request(`${url}?before=1&before=2`, { headers })).status, 400);
    const first = await (await app.request(url, { headers })).json() as { fires: Array<{ id: string; sourceSequence: number; sourceTaskId: string; taskId: string }>; nextBefore: number | null };
    assert.equal(first.fires.length, 25);
    assert.equal(first.nextBefore, first.fires[24]!.sourceSequence);
    assert.ok(first.fires.every(fire => fire.sourceTaskId !== fire.taskId));
    const second = await (await app.request(`${url}?before=${first.nextBefore}`, { headers })).json() as typeof first;
    assert.equal(second.fires.length, 5);
    assert.equal(second.nextBefore, null);
    assert.equal(new Set([...first.fires, ...second.fires].map(fire => fire.id)).size, 30);
    store.releasePersonalAgentDaemon(owner);
  } finally { store.close(); }
});

test('event-trigger API is authenticated, project-scoped, idempotent, strict, and documented', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Event triggers');
  const otherProject = store.createProject('Separate triggers');
  const agent = store.createPersonalAgent(project.id, { name: 'Project monitor', goal: 'Watch selected project events' });
  const otherAgent = store.createPersonalAgent(otherProject.id, { name: 'Separate monitor', goal: 'Keep another project separate' });
  const cloudAgent = store.createPersonalAgent(project.id, { name: 'Cloud review only', goal: 'Keep unattended work disabled', privacy: 'cloud-assisted' });
  const app = createApi(store, token);
  const url = `/v1/projects/${project.id}/personal-agents/${agent.id}/event-triggers`;
  try {
    assert.equal((await app.request(url)).status, 401);
    assert.equal((await app.request(`/v1/projects/${otherProject.id}/personal-agents/${agent.id}/event-triggers`, { headers })).status, 404);
    assert.equal((await app.request(`/v1/projects/${otherProject.id}/personal-agents/${otherAgent.id}/event-triggers`, { headers })).status, 200);

    const body = triggerInput({ quietHours: { start: '22:00', end: '07:00', timeZone: 'Europe/London' } });
    const created = await app.request(url, { method: 'POST', headers: { ...headers, 'idempotency-key': 'watch-failures-1' }, body: JSON.stringify(body) });
    assert.equal(created.status, 201);
    const trigger = (await created.json() as { trigger: { id: string; state: string; lastSequence: number; quietHours: { timeZone: string } } }).trigger;
    assert.equal(trigger.state, 'enabled');
    assert.equal(trigger.quietHours.timeZone, 'Europe/London');
    assert.ok(trigger.lastSequence > 0);

    const replay = await app.request(url, { method: 'POST', headers: { ...headers, 'idempotency-key': 'watch-failures-1' }, body: JSON.stringify(body) });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json() as { trigger: { id: string } }).trigger.id, trigger.id);
    const conflict = await app.request(url, { method: 'POST', headers: { ...headers, 'idempotency-key': 'watch-failures-1' }, body: JSON.stringify({ ...body, objective: 'A different action' }) });
    assert.equal(conflict.status, 409);
    const malformed = await app.request(url, { method: 'POST', headers: { ...headers, 'idempotency-key': 'watch-failures-2' }, body: JSON.stringify({ ...body, extra: true }) });
    assert.equal(malformed.status, 400);
    const cloudBackground = await app.request(`/v1/projects/${project.id}/personal-agents/${cloudAgent.id}/event-triggers`, {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'cloud-background-1' },
      body: JSON.stringify(triggerInput({ backgroundAllowed: true }))
    });
    assert.equal(cloudBackground.status, 409, 'cloud-assisted profiles cannot receive unattended trigger permission');
    const invalidQuietHours = await app.request(url, { method: 'POST', headers: { ...headers, 'idempotency-key': 'invalid-zone-1' },
      body: JSON.stringify(triggerInput({ quietHours: { start: '22:00', end: '07:00', timeZone: 'Mars/Olympus' } })) });
    assert.equal(invalidQuietHours.status, 400, 'invalid quiet-hour zones fail closed at the API boundary');

    const list = await app.request(url, { headers });
    assert.equal(list.status, 200);
    assert.deepEqual((await list.json() as { triggers: Array<{ id: string }> }).triggers.map(item => item.id), [trigger.id]);
    const openapi = await (await app.request('/v1/openapi.json', { headers })).json() as { paths: Record<string, Record<string, unknown>> };
    assert.ok(openapi.paths['/v1/projects/{projectId}/personal-agents/{agentId}/event-triggers']?.get);
    assert.ok(openapi.paths['/v1/projects/{projectId}/personal-agents/{agentId}/event-triggers']?.post);
    assert.ok(openapi.paths['/v1/projects/{projectId}/personal-agents/{agentId}/event-triggers/{triggerId}']?.delete);
    const revoked = await app.request(`${url}/${trigger.id}`, { method: 'DELETE', headers });
    assert.equal(revoked.status, 200);
    assert.equal((await revoked.json() as { trigger: { state: string } }).trigger.state, 'disabled');
  } finally { app.dispose(); store.close(); }
});

test('daemon creates one project-scoped task for future matching events and suppresses self-trigger loops', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Project event processing');
    const otherProject = store.createProject('Other project events');
    const agent = store.createPersonalAgent(project.id, { name: 'Local helper', goal: 'Review selected project failures' });
    const before = createFailure(store, project.id, 'An older failure');
    const trigger = store.createPersonalAgentEventTrigger(project.id, agent.id,
      triggerInput({ backgroundAllowed: true }), 'watch-future-failures').trigger;
    const instanceId = enableDaemon(store);
    assert.equal(store.processPersonalAgentEventTriggers(instanceId), 0, 'the trigger cursor excludes earlier failures');

    const failed = createFailure(store, project.id, 'Build a local report', 'failed');
    createFailure(store, otherProject.id, 'Unrelated project failure', 'failed');
    assert.equal(store.processPersonalAgentEventTriggers(instanceId), 1);
    const linked = store.listPersonalAgentTasks(project.id, agent.id) ?? [];
    assert.equal(linked.length, 1);
    assert.match(linked[0]!.objective, new RegExp(failed.id));
    assert.equal(linked[0]!.personalAgentBackgroundAllowed, true);
    assert.equal(linked[0]!.personalAgentContextSnapshot?.privacy, 'local-only');
    assert.equal(store.getPersonalAgentTaskBackgroundPolicy(project.id, linked[0]!.id).authorized, true);
    assert.equal(store.processPersonalAgentEventTriggers(instanceId), 0, 'replaying the cursor does not duplicate a fire');
    assert.equal(Number((store.db.prepare('SELECT COUNT(*) AS count FROM personal_agent_trigger_fires WHERE trigger_id=?').get(trigger.id) as { count: number }).count), 1);

    const ownTask = linked[0]!;
    const claim = store.claimNextTaskLease(project.id);
    assert.equal(claim?.task.id, ownTask.id);
    store.transitionTask(project.id, ownTask.id, claim!.task.revision, 'failed');
    assert.equal(store.processPersonalAgentEventTriggers(instanceId), 0, 'personal-agent tasks cannot recursively trigger themselves');
    assert.equal((store.listPersonalAgentTasks(project.id, agent.id) ?? []).length, 1);
    assert.equal(store.recentEvents(project.id, 100)?.filter(event => event.type === 'personal-agent.trigger-fired').length, 1);
    assert.equal(store.recentEvents(project.id, 100)?.some(event => event.type === 'personal-agent.trigger-fired' &&
      JSON.stringify(event.payload).includes(before.id)), false);
    store.releasePersonalAgentDaemon(instanceId);
  } finally { store.close(); }
});

test('event-trigger polling rotates fairly across more than one daemon batch', () => {
  const store = new Store(':memory:');
  try {
    const watchedProjects: Array<{ projectId: string; agentId: string }> = [];
    for (let index = 0; index < 25; index++) {
      const project = store.createProject(`Fair event trigger polling ${index}`);
      const agent = store.createPersonalAgent(project.id, { name: `Fair watcher ${index}`, goal: 'Observe every enabled trigger' });
      store.createPersonalAgentEventTrigger(project.id, agent.id, triggerInput({ notificationsEnabled: false }), `fair-trigger-${index}`);
      createFailure(store, project.id, `An event watched by trigger ${index}`);
      watchedProjects.push({ projectId: project.id, agentId: agent.id });
    }
    const instanceId = enableDaemon(store);
    for (let page = 0; page < 5; page++) assert.equal(store.processPersonalAgentEventTriggers(instanceId, undefined, 5), 5);
    assert.equal(watchedProjects.reduce((total, watched) => total + (store.listPersonalAgentTasks(watched.projectId, watched.agentId) ?? []).length, 0), 25,
      'triggers beyond the first configured batch receive their matching event');
    assert.equal(store.processPersonalAgentEventTriggers(instanceId, undefined, 5), 0,
      'a later round does not duplicate previously fired triggers');
    assert.equal(Number((store.db.prepare('SELECT COUNT(*) AS count FROM personal_agent_trigger_fires').get() as { count: number }).count), 25);
    store.releasePersonalAgentDaemon(instanceId);
  } finally { store.close(); }
});

test('event-trigger task creation records notification timing and applies quiet hours', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Quiet-hour trigger');
    const agent = store.createPersonalAgent(project.id, { name: 'Quiet helper', goal: 'Notify after quiet hours' });
    const now = new Date();
    const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
    const pad = (value: number) => String(value).padStart(2, '0');
    const clock = (value: number) => `${pad(Math.floor(((value % 1440) + 1440) % 1440 / 60))}:${pad(((value % 1440) + 1440) % 1440 % 60)}`;
    const trigger = store.createPersonalAgentEventTrigger(project.id, agent.id, triggerInput({
      quietHours: { start: clock(minute), end: clock(minute + 30), timeZone: 'UTC' }
    }), 'quiet-notification').trigger;
    const instanceId = enableDaemon(store);
    const failed = createFailure(store, project.id, 'A task that should notify later');
    const processedAt = new Date().toISOString();
    assert.equal(store.processPersonalAgentEventTriggers(instanceId, processedAt), 1);
    const fire = store.db.prepare(`SELECT notification_state AS notificationState,notification_due_at AS notificationDueAt,task_id AS taskId
      FROM personal_agent_trigger_fires WHERE trigger_id=?`).get(trigger.id) as { notificationState: string; notificationDueAt: string; taskId: string };
    assert.equal(fire.notificationState, 'pending');
    assert.ok(Date.parse(fire.notificationDueAt) > Date.parse(processedAt));
    assert.equal(store.deliverDuePersonalAgentTriggerNotifications(instanceId, processedAt), 0);
    const extendedLease = new Date(Date.parse(fire.notificationDueAt) + 60_000).toISOString();
    store.db.prepare('UPDATE personal_agent_daemon_runtime SET lease_expires_at=? WHERE id=1').run(extendedLease);
    assert.equal(store.deliverDuePersonalAgentTriggerNotifications(instanceId, fire.notificationDueAt), 1);
    assert.equal(store.db.prepare('SELECT notification_state AS state FROM personal_agent_trigger_fires WHERE trigger_id=?')
      .get(trigger.id)?.state, 'delivered');
    assert.equal(store.recentEvents(project.id, 100)?.filter(event => event.type === 'personal-agent.trigger-notification').length, 1);
    assert.notEqual(failed.id, fire.taskId);
    store.releasePersonalAgentDaemon(instanceId);
  } finally { store.close(); }
});

test('notification journal failure rolls back delivery and a restored pending receipt never replays', () => {
  const store = new Store(':memory:');
  const project = store.createProject('Notification recovery');
  const agent = store.createPersonalAgent(project.id, { name: 'Monitor', goal: 'Review failures' });
  const trigger = store.createPersonalAgentEventTrigger(project.id, agent.id, triggerInput(), 'receipt-recovery').trigger;
  const instanceId = enableDaemon(store);
  try {
    createFailure(store, project.id, 'Review failure');
    assert.equal(store.processPersonalAgentEventTriggers(instanceId), 1);
    store.db.exec(`CREATE TRIGGER fail_notification_journal BEFORE INSERT ON events
      WHEN NEW.type='personal-agent.trigger-notification' BEGIN SELECT RAISE(ABORT,'TEST_JOURNAL_FAILURE'); END`);
    assert.throws(() => store.deliverDuePersonalAgentTriggerNotifications(instanceId), /TEST_JOURNAL_FAILURE/u);
    const fire = () => store.db.prepare('SELECT notification_state AS state FROM personal_agent_trigger_fires WHERE trigger_id=?').get(trigger.id)?.state;
    assert.equal(fire(), 'pending');
    store.db.exec('DROP TRIGGER fail_notification_journal');
    assert.equal(store.deliverDuePersonalAgentTriggerNotifications(instanceId), 1);
    // Simulate a restored inconsistent fire while the durable journal survives.
    const due = new Date().toISOString();
    store.db.prepare(`UPDATE personal_agent_trigger_fires SET notification_state='pending',notification_due_at=? WHERE trigger_id=?`)
      .run(due, trigger.id);
    assert.equal(store.deliverDuePersonalAgentTriggerNotifications(instanceId), 0);
    assert.equal(fire(), 'delivered');
    assert.equal(store.recentEvents(project.id, 100)?.filter(event => event.type === 'personal-agent.trigger-notification').length, 1);
    assert.equal(store.deliverDuePersonalAgentTriggerNotifications(instanceId), 0);
  } finally { store.releasePersonalAgentDaemon(instanceId); store.close(); }
});

test('revocation immediately cancels queued follow-ups, suppresses notices, removes grants, and stops future fires', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Revoke event watch');
  const agent = store.createPersonalAgent(project.id, { name: 'Revocable helper', goal: 'Stop on user request' });
  const trigger = store.createPersonalAgentEventTrigger(project.id, agent.id,
    triggerInput({ backgroundAllowed: true }), 'revoke-watch').trigger;
  const instanceId = enableDaemon(store);
  const app = createApi(store, token);
  try {
    createFailure(store, project.id, 'One queued follow-up');
    assert.equal(store.processPersonalAgentEventTriggers(instanceId), 1);
    const task = (store.listPersonalAgentTasks(project.id, agent.id) ?? [])[0]!;
    assert.equal(task.state, 'queued');
    assert.equal(task.personalAgentBackgroundAllowed, true);

    const response = await app.request(`/v1/projects/${project.id}/personal-agents/${agent.id}/event-triggers/${trigger.id}`, {
      method: 'DELETE', headers
    });
    assert.equal(response.status, 200);
    const revoked = await response.json() as { trigger: { state: string }; cancellationRequested: boolean };
    assert.equal(revoked.trigger.state, 'disabled');
    assert.equal(revoked.cancellationRequested, false);
    assert.equal(store.getTask(project.id, task.id)?.state, 'cancelled');
    assert.equal(store.getPersonalAgentTaskBackgroundPolicy(project.id, task.id).authorized, false);
    assert.equal(store.db.prepare(`SELECT notification_state AS state FROM personal_agent_trigger_fires WHERE trigger_id=?`)
      .get(trigger.id)?.state, 'suppressed');

    createFailure(store, project.id, 'A failure after revocation');
    assert.equal(store.processPersonalAgentEventTriggers(instanceId), 0);
    assert.equal((store.listPersonalAgentTasks(project.id, agent.id) ?? []).length, 1);
  } finally { app.dispose(); store.releasePersonalAgentDaemon(instanceId); store.close(); }
});

test('revoking a trigger cancels an active local follow-up through persisted daemon policy', { timeout: 30_000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-event-trigger-revocation-'));
  const path = join(directory, 'store.db');
  let worker: Store | undefined = new Store(path);
  let observer: Store | undefined;
  let app: ReturnType<typeof createApi> | undefined;
  let daemon: PersonalAgentBackgroundDaemon | undefined;
  let run: Promise<void> | undefined;
  const controller = new AbortController();
  try {
    const project = worker.createProject('Triggered task cancellation');
    const agent = worker.createPersonalAgent(project.id, { name: 'Local recovery helper', goal: 'Stop promptly when the watch is revoked' });
    const trigger = worker.createPersonalAgentEventTrigger(project.id, agent.id, triggerInput({ backgroundAllowed: true }), 'active-watch').trigger;
    createFailure(worker, project.id, 'A source task to trigger recovery');
    worker.setPersonalAgentDaemonEnabled(true);
    let signalModelStarted!: () => void;
    const modelStarted = new Promise<void>(resolve => { signalModelStarted = resolve; });
    let signalAborted!: () => void;
    const requestAborted = new Promise<void>(resolve => { signalAborted = resolve; });
    let providerCalls = 0;
    const registry = new ModelRegistry([{ id: 'ollama', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }], (async (input, init) => {
      if (String(input).endsWith('/api/show')) return Response.json({ capabilities: ['completion', 'tools'] });
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model' }] });
      providerCalls++;
      signalModelStarted();
      return await new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) { reject(new Error('Expected the local provider request to be cancellable')); return; }
        if (signal.aborted) { signalAborted(); reject(signal.reason); return; }
        signal.addEventListener('abort', () => { signalAborted(); reject(signal.reason); }, { once: true });
      });
    }) as typeof fetch);
    daemon = new PersonalAgentBackgroundDaemon(worker, new Harness(worker, registry), { pollIntervalMs: 50, heartbeatIntervalMs: 50 });
    run = daemon.run(controller.signal);
    await modelStarted;
    const followUp = (worker.listPersonalAgentTasks(project.id, agent.id) ?? [])[0];
    assert.ok(followUp);
    assert.equal(followUp.state, 'running');
    observer = new Store(path);
    app = createApi(observer, token);
    const response = await app.request(`/v1/projects/${project.id}/personal-agents/${agent.id}/event-triggers/${trigger.id}`, {
      method: 'DELETE', headers
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json() as { cancellationRequested: boolean }).cancellationRequested, true);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([requestAborted, new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Triggered local inference did not stop after revocation')), 3_000);
      })]);
    } finally { if (timeout) clearTimeout(timeout); }
    const deadline = Date.now() + 2_000;
    while (Date.now() < deadline && worker.getTask(project.id, followUp.id)?.state === 'running') await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(worker.getTask(project.id, followUp.id)?.state, 'cancelled');
    assert.equal(worker.getPersonalAgentTaskBackgroundPolicy(project.id, followUp.id).authorized, false);
    assert.equal(providerCalls, 1, 'revocation cannot replay this triggered task');
    controller.abort();
  } finally {
    controller.abort(); app?.dispose(); observer?.close();
    await daemon?.stop().catch(() => {}); await run?.catch(() => {});
    worker?.close(); rmSync(directory, { recursive: true, force: true });
  }
});

test('schema 43 is upgraded to durable trigger tables without losing project data', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-event-trigger-migration-'));
  const path = join(directory, 'store.db');
  let store: Store | undefined;
  try {
    store = new Store(path);
    const project = store.createProject('Migration preservation');
    const agent = store.createPersonalAgent(project.id, { name: 'Preserved agent', goal: 'Retain records across migration' });
    store.db.exec(`DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP TABLE personal_agent_trigger_fires; DROP TABLE personal_agent_event_triggers;
      DROP TABLE personal_agent_event_trigger_poll_cursor; DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=43;`);
    store.close();
    store = new Store(path);
    assert.equal(Number((store.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), DATABASE_SCHEMA_VERSION);
    assert.equal(store.getProject(project.id)?.name, 'Migration preservation');
    assert.equal(store.getPersonalAgent(project.id, agent.id)?.name, 'Preserved agent');
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.deepEqual(store.listPersonalAgentEventTriggers(project.id, agent.id)?.triggers, []);
    const cursor = store.db.prepare(`SELECT last_project_id AS projectId,last_trigger_id AS triggerId
      FROM personal_agent_event_trigger_poll_cursor WHERE id=1`).get() as { projectId: string; triggerId: string };
    assert.deepEqual({ ...cursor }, { projectId: '', triggerId: '' });
  } finally {
    store?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
