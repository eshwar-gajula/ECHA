import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { createApi } from '../src/api.js';
import { PERSONAL_AGENT_SCHEDULE_MISFIRE_GRACE_MS, Store } from '../src/storage.js';

const token = randomBytes(32).toString('hex');
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

function input(options: Partial<{
  localDateTime: string; timeZone: string; misfirePolicy: 'run_once' | 'skip'; backgroundAllowed: boolean;
  disambiguation: 'earlier' | 'later'; objective: string;
  recurrence: { frequency: 'daily' } | { frequency: 'weekly'; weekdays: number[] };
}> = {}) {
  const future = new Date(Date.now() + 10 * 60_000).toISOString();
  return {
    objective: options.objective ?? 'Review the project summary once',
    localDateTime: options.localDateTime ?? future.slice(0, 16),
    timeZone: options.timeZone ?? 'UTC',
    misfirePolicy: options.misfirePolicy ?? 'run_once',
    backgroundAllowed: options.backgroundAllowed ?? false,
    ...(options.disambiguation ? { disambiguation: options.disambiguation } : {}),
    ...(options.recurrence ? { recurrence: options.recurrence } : {})
  };
}

function enableDaemon(store: Store): string {
  store.setPersonalAgentDaemonEnabled(true);
  const instanceId = randomUUID();
  assert.equal(store.tryAcquirePersonalAgentDaemon(instanceId, process.pid), true);
  return instanceId;
}

function setDueAt(store: Store, scheduleId: string, dueAt: string): void {
  store.db.prepare("UPDATE personal_agent_schedules SET due_at=? WHERE id=? AND state='scheduled'").run(dueAt, scheduleId);
}

test('schedule occurrence history is authenticated, scoped, bounded and cursor paginated', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('History project'), other = store.createProject('Other project');
    const agent = store.createPersonalAgent(project.id, { name: 'History helper', goal: 'Inspect scheduled work' });
    const schedule = store.createPersonalAgentSchedule(project.id, agent.id, input({ localDateTime: '2026-06-01T09:00' }), 'history').schedule;
    const insert = store.db.prepare(`INSERT INTO personal_agent_schedule_occurrences
      (id,project_id,schedule_id,occurrence_key,local_datetime,due_at,state,task_id,coalesced_count,coalesced_through_local_datetime,created_at)
      VALUES(?,?,?,?,?,?, 'skipped',NULL,?,?,?)`);
    for (let i = 0; i < 30; i++) {
      const local = new Date(Date.UTC(2026, 5, i + 1, 9)).toISOString().slice(0, 16);
      insert.run(randomUUID(), project.id, schedule.id, local, local, null, i === 0 ? 2 : 0,
        i === 0 ? '2026-06-03T09:00' : null, '2026-07-01T00:00:00.000Z');
    }
    const app = createApi(store, token);
    const url = `/v1/projects/${project.id}/personal-agents/${agent.id}/schedules/${schedule.id}/occurrences`;
    assert.equal((await app.request(url)).status, 401);
    assert.equal((await app.request(url.replace(project.id, other.id), { headers })).status, 404);
    assert.equal((await app.request(`${url}?before=bad`, { headers })).status, 400);
    assert.equal((await app.request(`${url}?before=2026-06-01T09:00&before=2026-06-02T09:00`, { headers })).status, 400);
    const first = await (await app.request(url, { headers })).json() as { occurrences: Array<{ id: string; localDateTime: string; coalescedCount: number }>; nextBefore: string | null };
    assert.equal(first.occurrences.length, 25);
    assert.equal(first.nextBefore, first.occurrences[24]!.localDateTime);
    const second = await (await app.request(`${url}?before=${encodeURIComponent(first.nextBefore!)}`, { headers })).json() as typeof first;
    assert.equal(second.occurrences.length, 5);
    assert.equal(second.nextBefore, null);
    assert.equal(second.occurrences[4]!.coalescedCount, 2);
    assert.equal(new Set([...first.occurrences, ...second.occurrences].map(row => row.id)).size, 30);
  } finally { store.close(); }
});

test('a corrupt persisted schedule is disabled without rolling back healthy due work', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Schedule recovery');
    const agent = store.createPersonalAgent(project.id, { name: 'Local helper', goal: 'Recover independent schedules' });
    const recurring = store.createPersonalAgentSchedule(project.id, agent.id, input({
      localDateTime: '2026-06-03T09:00', disambiguation: 'earlier', recurrence: { frequency: 'daily' }
    }), 'corrupt-recurring').schedule;
    const snapshot = store.createPersonalAgentSchedule(project.id, agent.id, input({
      localDateTime: '2026-06-03T09:01'
    }), 'corrupt-snapshot').schedule;
    const healthy = store.createPersonalAgentSchedule(project.id, agent.id, input({
      localDateTime: '2026-06-03T09:02'
    }), 'healthy').schedule;
    // Simulate persisted, syntactically valid JSON that fails the application schema.
    store.db.prepare('UPDATE personal_agent_schedules SET recurrence_json=? WHERE id=?')
      .run('{"frequency":"monthly"}', recurring.id);
    store.db.prepare('UPDATE personal_agent_schedules SET profile_snapshot_json=? WHERE id=?').run('{}', snapshot.id);
    const owner = enableDaemon(store);
    const now = '2026-06-03T09:03:00.000Z';
    assert.equal(store.promoteDuePersonalAgentSchedules(owner, now), 1);
    assert.equal(store.promoteDuePersonalAgentSchedules(owner, now), 0);
    const rows = store.db.prepare('SELECT id,state,task_id AS taskId FROM personal_agent_schedules WHERE project_id=?')
      .all(project.id) as Array<{ id: string; state: string; taskId: string | null }>;
    assert.equal(rows.find(row => row.id === recurring.id)?.state, 'disabled');
    assert.equal(rows.find(row => row.id === snapshot.id)?.state, 'disabled');
    assert.equal(rows.find(row => row.id === healthy.id)?.state, 'promoted');
    assert.ok(rows.find(row => row.id === healthy.id)?.taskId);
    const listed = store.listPersonalAgentSchedules(project.id, agent.id)?.schedules;
    assert.equal(listed?.find(row => row.id === recurring.id)?.state, 'disabled');
    assert.equal(listed?.find(row => row.id === recurring.id)?.recurrence, null);
    assert.equal(store.listPersonalAgentTasks(project.id, agent.id)?.length, 1);
    const events = store.db.prepare("SELECT payload FROM events WHERE scope_id=? AND type='personal-agent.schedule-disabled'")
      .all(project.id) as Array<{ payload: string }>;
    assert.equal(events.length, 2);
    assert.ok(events.every(event => JSON.parse(event.payload).reason === 'invalid-persisted-schedule'));
    store.releasePersonalAgentDaemon(owner);
  } finally { store.close(); }
});

test('unexpected storage failures roll back promotion and leave schedules retryable', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Schedule storage failure');
    const agent = store.createPersonalAgent(project.id, { name: 'Local helper', goal: 'Retry after storage recovery' });
    const schedule = store.createPersonalAgentSchedule(project.id, agent.id,
      input({ localDateTime: '2026-06-03T09:00' }), 'storage-failure').schedule;
    const owner = enableDaemon(store);
    store.db.exec(`CREATE TRIGGER fail_schedule_task BEFORE INSERT ON tasks BEGIN SELECT RAISE(ABORT,'fixture storage failure'); END`);
    assert.throws(() => store.promoteDuePersonalAgentSchedules(owner, '2026-06-03T09:01:00.000Z'), /fixture storage failure/u);
    assert.equal(store.listPersonalAgentSchedules(project.id, agent.id)?.schedules[0]?.state, 'scheduled');
    assert.equal(store.listPersonalAgentTasks(project.id, agent.id)?.length, 0);
    store.db.exec('DROP TRIGGER fail_schedule_task');
    assert.equal(store.promoteDuePersonalAgentSchedules(owner, '2026-06-03T09:01:00.000Z'), 1);
    assert.equal(store.listPersonalAgentSchedules(project.id, agent.id)?.schedules[0]?.id, schedule.id);
    store.releasePersonalAgentDaemon(owner);
  } finally { store.close(); }
});

test('schedule API is authenticated, project-scoped, documented, and strict about idempotent requests', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Schedules');
  const otherProject = store.createProject('Other schedule project');
  const agent = store.createPersonalAgent(project.id, { name: 'Research partner', goal: 'Keep research tasks distinct' });
  const otherAgent = store.createPersonalAgent(otherProject.id, { name: 'Other partner', goal: 'Keep another project isolated' });
  const app = createApi(store, token);
  const url = `/v1/projects/${project.id}/personal-agents/${agent.id}/schedules`;
  try {
    assert.equal((await app.request(url)).status, 401);
    assert.equal((await app.request(`/v1/projects/${otherProject.id}/personal-agents/${agent.id}/schedules`, { headers })).status, 404);
    assert.equal((await app.request(`/v1/projects/${otherProject.id}/personal-agents/${otherAgent.id}/schedules`, { headers })).status, 200);

    const body = input();
    const created = await app.request(url, { method: 'POST', headers: { ...headers, 'idempotency-key': 'schedule-once-1' }, body: JSON.stringify(body) });
    assert.equal(created.status, 201);
    const first = (await created.json() as { schedule: { id: string; state: string; backgroundAllowed: boolean; timeZone: string } }).schedule;
    assert.equal(first.state, 'scheduled');
    assert.equal(first.backgroundAllowed, false);
    assert.equal(first.timeZone, 'UTC');

    const replay = await app.request(url, { method: 'POST', headers: { ...headers, 'idempotency-key': 'schedule-once-1' }, body: JSON.stringify(body) });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json() as { schedule: { id: string } }).schedule.id, first.id);
    const conflict = await app.request(url, { method: 'POST', headers: { ...headers, 'idempotency-key': 'schedule-once-1' }, body: JSON.stringify({ ...body, objective: 'A different task' }) });
    assert.equal(conflict.status, 409);
    const malformed = await app.request(url, { method: 'POST', headers: { ...headers, 'idempotency-key': 'schedule-once-2' }, body: JSON.stringify({ ...body, extra: true }) });
    assert.equal(malformed.status, 400);
    assert.equal((await app.request(`${url}/unknown`, { method: 'DELETE', headers })).status, 404);

    const list = await app.request(url, { headers });
    assert.equal(list.status, 200);
    assert.deepEqual((await list.json() as { schedules: Array<{ id: string }> }).schedules.map(item => item.id), [first.id]);
    const openapi = await (await app.request('/v1/openapi.json', { headers })).json() as { paths: Record<string, Record<string, unknown>> };
    assert.ok(openapi.paths['/v1/projects/{projectId}/personal-agents/{agentId}/schedules']?.get);
    assert.ok(openapi.paths['/v1/projects/{projectId}/personal-agents/{agentId}/schedules']?.post);
    assert.ok(openapi.paths['/v1/projects/{projectId}/personal-agents/{agentId}/schedules/{scheduleId}']?.delete);
  } finally { app.dispose(); store.close(); }
});

test('schedule API rejects invalid zones, DST gaps, and unresolved repeated local times', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('DST schedule cases');
  const agent = store.createPersonalAgent(project.id, { name: 'Timezone helper', goal: 'Schedule with clear local times' });
  const cloudAgent = store.createPersonalAgent(project.id, { name: 'Cloud helper', goal: 'Keep cloud tasks foreground only', privacy: 'cloud-assisted' });
  const app = createApi(store, token);
  const url = `/v1/projects/${project.id}/personal-agents/${agent.id}/schedules`;
  try {
    const request = (body: unknown, key: string, path = url) => app.request(path, {
      method: 'POST', headers: { ...headers, 'idempotency-key': key }, body: JSON.stringify(body)
    });
    assert.equal((await request(input({ timeZone: 'Mars/Olympus' }), 'invalid-zone')).status, 400);
    assert.equal((await request(input({ localDateTime: '2026-03-08T02:30', timeZone: 'America/New_York' }), 'dst-gap')).status, 400);
    assert.equal((await request(input({ localDateTime: '2026-11-01T01:30', timeZone: 'America/New_York' }), 'dst-overlap')).status, 400);
    const earlier = await request(input({ localDateTime: '2026-11-01T01:30', timeZone: 'America/New_York', disambiguation: 'earlier' }), 'dst-earlier');
    const later = await request(input({ localDateTime: '2026-11-01T01:30', timeZone: 'America/New_York', disambiguation: 'later' }), 'dst-later');
    assert.equal(earlier.status, 201);
    assert.equal(later.status, 201);
    const earlierDue = Date.parse((await earlier.json() as { schedule: { dueAt: string } }).schedule.dueAt);
    const laterDue = Date.parse((await later.json() as { schedule: { dueAt: string } }).schedule.dueAt);
    assert.equal(laterDue - earlierDue, 60 * 60_000);

    const cloudUrl = `/v1/projects/${project.id}/personal-agents/${cloudAgent.id}/schedules`;
    const cloudGrant = await request(input({ backgroundAllowed: true }), 'cloud-background', cloudUrl);
    assert.equal(cloudGrant.status, 409);
    const foregroundOnly = await request(input({ backgroundAllowed: false }), 'cloud-foreground', cloudUrl);
    assert.equal(foregroundOnly.status, 201);
  } finally { app.dispose(); store.close(); }
});

test('recurring schedule API canonicalizes weekly days for idempotency and requires an overlap policy', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Recurring schedule API');
  const agent = store.createPersonalAgent(project.id, { name: 'Weekly helper', goal: 'Run only on selected local weekdays' });
  const app = createApi(store, token);
  const url = `/v1/projects/${project.id}/personal-agents/${agent.id}/schedules`;
  try {
    const request = (body: unknown, key: string) => app.request(url, {
      method: 'POST', headers: { ...headers, 'idempotency-key': key }, body: JSON.stringify(body)
    });
    const base = input({ localDateTime: '2026-06-03T09:00', timeZone: 'UTC', disambiguation: 'earlier',
      recurrence: { frequency: 'weekly', weekdays: [5, 1, 3] } });
    const missingPolicy = { ...base } as Record<string, unknown>;
    delete missingPolicy.disambiguation;
    assert.equal((await request(missingPolicy, 'weekly-no-overlap-choice')).status, 400);

    const created = await request(base, 'weekly-canonical');
    assert.equal(created.status, 201);
    const first = (await created.json() as { schedule: { id: string; recurrence: unknown; occurrenceIndex: number; occurrenceCount: number } }).schedule;
    assert.deepEqual(first.recurrence, { frequency: 'weekly', weekdays: [1, 3, 5] });
    assert.equal(first.occurrenceIndex, 0);
    assert.equal(first.occurrenceCount, 0);

    const replay = await request({ ...base, recurrence: { frequency: 'weekly', weekdays: [1, 3, 5] } }, 'weekly-canonical');
    assert.equal(replay.status, 200);
    assert.equal((await replay.json() as { schedule: { id: string } }).schedule.id, first.id);
    const invalid = await request({ ...base, recurrence: { frequency: 'weekly', weekdays: [1, 1] } }, 'weekly-invalid');
    assert.equal(invalid.status, 400);

    const listed = await app.request(url, { headers });
    assert.equal(listed.status, 200);
    assert.deepEqual((await listed.json() as { schedules: Array<{ id: string; recurrence: unknown }> }).schedules
      .find(item => item.id === first.id)?.recurrence, { frequency: 'weekly', weekdays: [1, 3, 5] });

    const startBoundary = await request(input({ localDateTime: '2026-06-01T09:00', timeZone: 'UTC', disambiguation: 'earlier',
      recurrence: { frequency: 'weekly', weekdays: [5] }, objective: 'Begin on the first selected weekday' }), 'weekly-start-boundary');
    assert.equal(startBoundary.status, 201);
    const boundarySchedule = (await startBoundary.json() as { schedule: { localDateTime: string; dueAt: string } }).schedule;
    assert.equal(boundarySchedule.localDateTime, '2026-06-05T09:00');
    assert.equal(boundarySchedule.dueAt, '2026-06-05T09:00:00.000Z');
  } finally { app.dispose(); store.close(); }
});

test('disabling an unpromoted schedule is durable and repeatable; promoted schedules cannot be disabled', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Disable schedules');
    const agent = store.createPersonalAgent(project.id, { name: 'Local helper', goal: 'Keep one-time work manageable' });
    const scheduled = store.createPersonalAgentSchedule(project.id, agent.id, input(), 'disable-me').schedule;
    assert.equal(store.disablePersonalAgentSchedule(project.id, agent.id, scheduled.id)?.state, 'disabled');
    assert.equal(store.disablePersonalAgentSchedule(project.id, agent.id, scheduled.id)?.state, 'disabled');
    assert.equal(store.recentEvents(project.id, 100)?.filter(event => event.type === 'personal-agent.schedule-disabled').length, 1);

    const due = store.createPersonalAgentSchedule(project.id, agent.id, input({ backgroundAllowed: true }), 'promote-me').schedule;
    const instanceId = enableDaemon(store);
    const now = new Date().toISOString();
    setDueAt(store, due.id, new Date(Date.now() - 1_000).toISOString());
    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, now), 1);
    assert.throws(() => store.disablePersonalAgentSchedule(project.id, agent.id, due.id), /SCHEDULE_NOT_DISABLEABLE/);
    store.releasePersonalAgentDaemon(instanceId);
  } finally { store.close(); }
});

test('schedule promotion requires daemon opt-in and an exact live lease, then links one task with only its explicit grant', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-personal-agent-schedule-lease-'));
  const path = join(directory, 'store.db');
  const store = new Store(path);
  let observer: Store | undefined;
  try {
    const project = store.createProject('Lease-owned schedules');
    const agent = store.createPersonalAgent(project.id, { name: 'Local helper', goal: 'Promote scheduled tasks once' });
    const schedule = store.createPersonalAgentSchedule(project.id, agent.id, input({ backgroundAllowed: true }), 'lease-grant').schedule;
    const now = new Date().toISOString();
    setDueAt(store, schedule.id, new Date(Date.now() - 1_000).toISOString());
    const foreignInstance = randomUUID();
    assert.equal(store.promoteDuePersonalAgentSchedules(foreignInstance, now), 0);
    assert.equal(store.listPersonalAgentSchedules(project.id, agent.id)?.schedules[0]?.state, 'scheduled');

    store.setPersonalAgentDaemonEnabled(true);
    const instanceId = randomUUID();
    assert.equal(store.tryAcquirePersonalAgentDaemon(instanceId, process.pid), true);
    observer = new Store(path);
    assert.equal(observer.promoteDuePersonalAgentSchedules(randomUUID(), now), 0, 'another instance cannot use the active worker lease');
    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, now), 1);
    assert.equal(observer.promoteDuePersonalAgentSchedules(instanceId, now), 0, 'a repeated poll cannot create a duplicate task');
    const promoted = store.listPersonalAgentSchedules(project.id, agent.id)?.schedules[0];
    assert.equal(promoted?.state, 'promoted');
    assert.ok(promoted?.taskId);
    const task = store.getTask(project.id, promoted.taskId);
    assert.equal(task?.state, 'queued');
    assert.equal(task?.objective, 'Review the project summary once');
    assert.equal(store.getPersonalAgentForTask(project.id, promoted.taskId)?.id, agent.id);
    const policy = store.getPersonalAgentTaskBackgroundPolicy(project.id, promoted.taskId);
    assert.equal(policy.authorized, true);
    assert.equal(store.recentEvents(project.id, 100)?.filter(event => event.type === 'personal-agent.schedule-promoted').length, 1);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
    store.releasePersonalAgentDaemon(instanceId);
  } finally { observer?.close(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('run_once recovers an offline schedule exactly once; schedules without a grant become queued but unauthorized', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Offline schedule recovery');
    const agent = store.createPersonalAgent(project.id, { name: 'Foreground helper', goal: 'Queue offline work safely' });
    const schedule = store.createPersonalAgentSchedule(project.id, agent.id, input({ backgroundAllowed: false }), 'offline-run-once').schedule;
    setDueAt(store, schedule.id, new Date(Date.now() - 5 * 60_000).toISOString());
    const instanceId = enableDaemon(store);
    const now = new Date().toISOString();
    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, now), 1);
    const promoted = store.listPersonalAgentSchedules(project.id, agent.id)?.schedules[0];
    assert.equal(promoted?.state, 'promoted');
    assert.ok(promoted?.taskId);
    assert.equal(store.getPersonalAgentTaskBackgroundPolicy(project.id, promoted.taskId).authorized, false);
    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, now), 0);
    assert.equal(store.listPersonalAgentTasks(project.id, agent.id)?.length, 1);
    store.releasePersonalAgentDaemon(instanceId);
  } finally { store.close(); }
});

test('skip policy applies the documented one-minute grace and paused agents are deferred', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Schedule misfires');
    const agent = store.createPersonalAgent(project.id, { name: 'Paused helper', goal: 'Defer when paused' });
    const paused = store.createPersonalAgentSchedule(project.id, agent.id, input({ backgroundAllowed: false }), 'paused-due').schedule;
    const skip = store.createPersonalAgentSchedule(project.id, agent.id, input({ misfirePolicy: 'skip' }), 'skip-overdue').schedule;
    const grace = store.createPersonalAgentSchedule(project.id, agent.id, input({ misfirePolicy: 'skip' }), 'within-grace').schedule;
    const nowMs = Date.now();
    setDueAt(store, paused.id, new Date(nowMs - 2 * PERSONAL_AGENT_SCHEDULE_MISFIRE_GRACE_MS).toISOString());
    setDueAt(store, skip.id, new Date(nowMs - PERSONAL_AGENT_SCHEDULE_MISFIRE_GRACE_MS - 1).toISOString());
    setDueAt(store, grace.id, new Date(nowMs - 15_000).toISOString());
    store.updatePersonalAgent(project.id, agent.id, { state: 'paused' });
    const instanceId = enableDaemon(store);
    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, new Date(nowMs).toISOString()), 0);
    assert.equal(store.listPersonalAgentSchedules(project.id, agent.id)?.schedules.find(item => item.id === paused.id)?.state, 'scheduled');
    assert.equal(store.listPersonalAgentSchedules(project.id, agent.id)?.schedules.find(item => item.id === skip.id)?.state, 'skipped');
    assert.equal(store.listPersonalAgentSchedules(project.id, agent.id)?.schedules.find(item => item.id === grace.id)?.state, 'scheduled');
    store.updatePersonalAgent(project.id, agent.id, { state: 'active' });
    const later = new Date(Date.now() + 1).toISOString();
    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, later), 2);
    assert.equal(store.listPersonalAgentSchedules(project.id, agent.id)?.schedules.find(item => item.id === paused.id)?.state, 'promoted');
    assert.equal(store.listPersonalAgentSchedules(project.id, agent.id)?.schedules.find(item => item.id === grace.id)?.state, 'promoted');
    store.releasePersonalAgentDaemon(instanceId);
  } finally { store.close(); }
});

test('paused and privacy-revoked schedules cannot starve eligible schedules in a bounded batch', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Fair schedule promotion');
    const pausedAgent = store.createPersonalAgent(project.id, { name: 'Paused', goal: 'Wait for resumption' });
    const revokedAgent = store.createPersonalAgent(project.id, { name: 'Revoked', goal: 'Wait for local authorization' });
    const readyAgent = store.createPersonalAgent(project.id, { name: 'Ready', goal: 'Process authorized schedules' });
    const paused = store.createPersonalAgentSchedule(project.id, pausedAgent.id, input({}), 'paused-first').schedule;
    const revoked = store.createPersonalAgentSchedule(project.id, revokedAgent.id,
      input({ backgroundAllowed: true }), 'revoked-first').schedule;
    const ready = store.createPersonalAgentSchedule(project.id, readyAgent.id,
      input({ recurrence: { frequency: 'daily' }, disambiguation: 'earlier' }), 'ready-recurring').schedule;
    const now = new Date().toISOString();
    setDueAt(store, paused.id, new Date(Date.parse(now) - 3000).toISOString());
    setDueAt(store, revoked.id, new Date(Date.parse(now) - 2000).toISOString());
    setDueAt(store, ready.id, new Date(Date.parse(now) - 1000).toISOString());
    store.updatePersonalAgent(project.id, pausedAgent.id, { state: 'paused' });
    store.updatePersonalAgent(project.id, revokedAgent.id, { privacy: 'cloud-assisted' });
    const instanceId = enableDaemon(store);
    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, now, 1), 1);
    assert.equal(store.listPersonalAgentSchedules(project.id, pausedAgent.id)?.schedules[0]?.state, 'scheduled');
    assert.equal(store.listPersonalAgentSchedules(project.id, revokedAgent.id)?.schedules[0]?.state, 'scheduled');
    assert.equal(store.listPersonalAgentSchedules(project.id, readyAgent.id)?.schedules[0]?.occurrenceCount, 1);
    store.updatePersonalAgent(project.id, pausedAgent.id, { state: 'active' });
    store.updatePersonalAgent(project.id, revokedAgent.id, { privacy: 'local-only' });
    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, now, 1), 1);
    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, now, 1), 1);
    assert.equal(store.listPersonalAgentSchedules(project.id, pausedAgent.id)?.schedules[0]?.state, 'promoted');
    assert.equal(store.listPersonalAgentSchedules(project.id, revokedAgent.id)?.schedules[0]?.state, 'promoted');
    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, now, 1), 0);
    store.releasePersonalAgentDaemon(instanceId);
  } finally { store.close(); }
});

test('daily recurrence promotes one durable occurrence, advances, and does not replay on repeated polls', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-personal-agent-recurring-restart-'));
  const path = join(directory, 'store.db');
  let store = new Store(path);
  try {
    const project = store.createProject('Daily recurring schedule');
    const agent = store.createPersonalAgent(project.id, { name: 'Daily helper', goal: 'Create one task per daily occurrence' });
    const schedule = store.createPersonalAgentSchedule(project.id, agent.id, input({
      localDateTime: '2026-06-03T09:00', timeZone: 'UTC', disambiguation: 'earlier', recurrence: { frequency: 'daily' }
    }), 'daily-occurrence').schedule;
    const instanceId = enableDaemon(store);
    const now = '2026-06-03T09:00:00.000Z';

    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, now), 1);
    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, now), 0);
    const current = store.listPersonalAgentSchedules(project.id, agent.id)?.schedules[0];
    assert.equal(current?.id, schedule.id);
    assert.equal(current?.state, 'scheduled');
    assert.equal(current?.recurrence?.frequency, 'daily');
    assert.equal(current?.occurrenceIndex, 1);
    assert.equal(current?.occurrenceCount, 1);
    assert.ok(current?.lastTaskId);
    assert.equal(current?.dueAt, '2026-06-04T09:00:00.000Z');
    assert.equal(store.listPersonalAgentTasks(project.id, agent.id)?.length, 1);
    const history = store.db.prepare(`SELECT occurrence_key AS occurrenceKey,state,task_id AS taskId
      FROM personal_agent_schedule_occurrences WHERE schedule_id=?`).all(schedule.id) as
        Array<{ occurrenceKey: string; state: string; taskId: string | null }>;
    assert.deepEqual(history.map(row => ({ ...row })), [
      { occurrenceKey: '2026-06-03T09:00', state: 'promoted', taskId: current?.lastTaskId }
    ]);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
    store.releasePersonalAgentDaemon(instanceId);
    store.close();
    store = new Store(path);
    const restarted = store.listPersonalAgentSchedules(project.id, agent.id)?.schedules[0];
    assert.equal(restarted?.id, schedule.id);
    assert.equal(restarted?.state, 'scheduled');
    assert.equal(restarted?.dueAt, '2026-06-04T09:00:00.000Z');
    assert.equal(restarted?.occurrenceIndex, 1);
    assert.equal(restarted?.occurrenceCount, 1);
    assert.equal(restarted?.lastTaskId, current?.lastTaskId);
    assert.equal(store.getTask(project.id, current!.lastTaskId!)?.state, 'queued');
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('recurring run_once and skip policies fast-forward missed local dates without a task burst', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Recurring offline recovery');
    const agent = store.createPersonalAgent(project.id, { name: 'Recovery helper', goal: 'Avoid replaying an offline backlog' });
    const runOnce = store.createPersonalAgentSchedule(project.id, agent.id, input({
      localDateTime: '2026-06-01T09:00', timeZone: 'UTC', disambiguation: 'earlier', recurrence: { frequency: 'daily' }
    }), 'daily-run-once').schedule;
    const skip = store.createPersonalAgentSchedule(project.id, agent.id, input({
      localDateTime: '2026-06-01T09:00', timeZone: 'UTC', disambiguation: 'earlier', recurrence: { frequency: 'daily' },
      misfirePolicy: 'skip', objective: 'Skip an offline daily occurrence'
    }), 'daily-skip').schedule;
    const instanceId = enableDaemon(store);
    const now = '2026-06-05T10:00:00.000Z';

    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, now), 1, 'skip occurrence is recorded but does not count as a task');
    const current = store.listPersonalAgentSchedules(project.id, agent.id)?.schedules ?? [];
    const runOnceCurrent = current.find(item => item.id === runOnce.id);
    const skipCurrent = current.find(item => item.id === skip.id);
    assert.equal(runOnceCurrent?.state, 'scheduled');
    assert.equal(skipCurrent?.state, 'scheduled');
    assert.ok(Date.parse(runOnceCurrent?.dueAt ?? '') > Date.parse(now), 'run_once advances beyond the offline window');
    assert.ok(Date.parse(skipCurrent?.dueAt ?? '') > Date.parse(now), 'skip advances beyond the offline window');
    assert.equal(store.listPersonalAgentTasks(project.id, agent.id)?.length, 1);
    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, now), 0, 'a second poll cannot replay the coalesced backlog');

    const runHistory = store.db.prepare(`SELECT state,coalesced_count AS coalescedCount,
      coalesced_through_local_datetime AS coalescedThroughLocalDateTime
      FROM personal_agent_schedule_occurrences WHERE schedule_id=?`).all(runOnce.id) as
        Array<{ state: string; coalescedCount: number; coalescedThroughLocalDateTime: string | null }>;
    const skipHistory = store.db.prepare(`SELECT state,coalesced_count AS coalescedCount,
      coalesced_through_local_datetime AS coalescedThroughLocalDateTime
      FROM personal_agent_schedule_occurrences WHERE schedule_id=?`).all(skip.id) as
        Array<{ state: string; coalescedCount: number; coalescedThroughLocalDateTime: string | null }>;
    assert.deepEqual(runHistory.map(row => ({ ...row })), [{ state: 'promoted', coalescedCount: 4,
      coalescedThroughLocalDateTime: '2026-06-05T09:00' }]);
    assert.deepEqual(skipHistory.map(row => ({ ...row })), [{ state: 'skipped', coalescedCount: 4,
      coalescedThroughLocalDateTime: '2026-06-05T09:00' }]);
    assert.equal(runOnceCurrent?.occurrenceIndex, 5);
    assert.equal(runOnceCurrent?.occurrenceCount, 5);
    assert.equal(skipCurrent?.occurrenceIndex, 5);
    assert.equal(skipCurrent?.occurrenceCount, 5);
    store.releasePersonalAgentDaemon(instanceId);
  } finally { store.close(); }
});

test('offline recurrence recovery respects the chosen instant during the repeated DST hour', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Repeated hour recovery');
    const agent = store.createPersonalAgent(project.id, { name: 'Calendar helper', goal: 'Recover scheduled work' });
    const create = (disambiguation: 'earlier' | 'later') => store.createPersonalAgentSchedule(project.id, agent.id, input({
      localDateTime: '2026-10-31T01:30', timeZone: 'America/New_York', disambiguation, recurrence: { frequency: 'daily' }
    }), `repeated-hour-${disambiguation}`).schedule;
    const earlier = create('earlier'), later = create('later');
    const instanceId = enableDaemon(store);
    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, '2026-11-01T05:45:00.000Z'), 2);
    let schedules = store.listPersonalAgentSchedules(project.id, agent.id)!.schedules;
    assert.equal(schedules.find(item => item.id === later.id)?.dueAt, '2026-11-01T06:30:00.000Z',
      'the later occurrence is still in the future');
    assert.equal(schedules.find(item => item.id === earlier.id)?.dueAt, '2026-11-02T06:30:00.000Z');
    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, '2026-11-01T05:45:00.000Z'), 0);
    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, '2026-11-01T06:30:00.000Z'), 1);
    schedules = store.listPersonalAgentSchedules(project.id, agent.id)!.schedules;
    assert.equal(schedules.find(item => item.id === later.id)?.dueAt, '2026-11-02T06:30:00.000Z');
    store.releasePersonalAgentDaemon(instanceId);

    const other = create('earlier');
    assert.equal(other.id, earlier.id, 'duplicate creation remains idempotent');
    const delayed = store.createPersonalAgentSchedule(project.id, agent.id, input({
      localDateTime: '2026-10-31T01:30', timeZone: 'America/New_York', disambiguation: 'earlier',
      recurrence: { frequency: 'daily' }
    }), 'second-offline-recovery').schedule;
    const nextOwner = enableDaemon(store);
    assert.equal(store.promoteDuePersonalAgentSchedules(nextOwner, '2026-11-01T06:15:00.000Z'), 1);
    const history = store.db.prepare(`SELECT coalesced_count AS count, coalesced_through_local_datetime AS through
      FROM personal_agent_schedule_occurrences WHERE schedule_id=?`).get(delayed.id) as { count: number; through: string };
    assert.deepEqual({ ...history }, { count: 1, through: '2026-11-01T01:30' },
      'the earlier occurrence has already happened even though the clock reads 01:15');
    assert.equal(store.promoteDuePersonalAgentSchedules(nextOwner, '2026-11-01T06:30:00.000Z'), 0);
    store.releasePersonalAgentDaemon(nextOwner);
  } finally { store.close(); }
});

test('weekly recurrence records a DST-gap occurrence without a fabricated due instant', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Recurring DST gap');
    const agent = store.createPersonalAgent(project.id, { name: 'DST helper', goal: 'Advance across local daylight-saving changes' });
    const schedule = store.createPersonalAgentSchedule(project.id, agent.id, input({
      localDateTime: '2026-03-01T02:30', timeZone: 'America/New_York', disambiguation: 'earlier',
      recurrence: { frequency: 'weekly', weekdays: [7] }
    }), 'weekly-dst-gap').schedule;
    const instanceId = enableDaemon(store);

    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, '2026-03-01T07:30:00.000Z'), 1);
    const current = store.listPersonalAgentSchedules(project.id, agent.id)?.schedules[0];
    assert.equal(current?.dueAt, '2026-03-15T06:30:00.000Z');
    assert.equal(current?.occurrenceIndex, 2);
    assert.equal(current?.occurrenceCount, 2);
    const history = store.db.prepare(`SELECT occurrence_key AS occurrenceKey,due_at AS dueAt,state
      FROM personal_agent_schedule_occurrences WHERE schedule_id=? ORDER BY occurrence_key`).all(schedule.id) as
        Array<{ occurrenceKey: string; dueAt: string | null; state: string }>;
    assert.deepEqual(history.map(row => ({ ...row })), [
      { occurrenceKey: '2026-03-01T02:30', dueAt: '2026-03-01T07:30:00.000Z', state: 'promoted' },
      { occurrenceKey: '2026-03-08T02:30', dueAt: null, state: 'skipped' }
    ]);
    assert.ok(store.recentEvents(project.id, 100)?.some(event => event.type === 'personal-agent.schedule-skipped' &&
      JSON.stringify(event.payload).includes('daylight-saving-gap')));
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
    store.releasePersonalAgentDaemon(instanceId);
  } finally { store.close(); }
});

test('a recurring schedule whose first matching date is a DST gap starts at the next valid occurrence', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Initial recurring DST gap');
    const agent = store.createPersonalAgent(project.id, { name: 'Calendar helper', goal: 'Skip nonexistent local times' });
    const schedule = store.createPersonalAgentSchedule(project.id, agent.id, input({
      localDateTime: '2026-03-08T02:30', timeZone: 'America/New_York', disambiguation: 'earlier',
      recurrence: { frequency: 'weekly', weekdays: [7] }
    }), 'initial-weekly-dst-gap').schedule;

    assert.equal(schedule.localDateTime, '2026-03-15T02:30');
    assert.equal(schedule.dueAt, '2026-03-15T06:30:00.000Z');
    assert.equal(schedule.occurrenceIndex, 1);
    assert.equal(schedule.occurrenceCount, 1);
    const history = store.db.prepare(`SELECT occurrence_key AS occurrenceKey,due_at AS dueAt,state
      FROM personal_agent_schedule_occurrences WHERE schedule_id=?`).all(schedule.id) as
        Array<{ occurrenceKey: string; dueAt: string | null; state: string }>;
    assert.deepEqual(history.map(row => ({ ...row })), [
      { occurrenceKey: '2026-03-08T02:30', dueAt: null, state: 'skipped' }
    ]);
    assert.ok(store.recentEvents(project.id, 100)?.some(event => event.type === 'personal-agent.schedule-skipped' &&
      JSON.stringify(event.payload).includes('daylight-saving-gap')));
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { store.close(); }
});

test('disabling a recurring schedule retains its already-promoted occurrence and task', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Disable recurring schedule');
    const agent = store.createPersonalAgent(project.id, { name: 'Recurring helper', goal: 'Keep completed work inspectable' });
    const schedule = store.createPersonalAgentSchedule(project.id, agent.id, input({
      localDateTime: '2026-06-03T09:00', timeZone: 'UTC', disambiguation: 'earlier', recurrence: { frequency: 'daily' }
    }), 'disable-after-occurrence').schedule;
    const instanceId = enableDaemon(store);
    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, '2026-06-03T09:00:00.000Z'), 1);
    const before = store.listPersonalAgentSchedules(project.id, agent.id)?.schedules[0];
    assert.ok(before?.lastTaskId);
    assert.equal(store.disablePersonalAgentSchedule(project.id, agent.id, schedule.id)?.state, 'disabled');
    const history = store.db.prepare(`SELECT state,task_id AS taskId FROM personal_agent_schedule_occurrences WHERE schedule_id=?`)
      .all(schedule.id) as Array<{ state: string; taskId: string | null }>;
    assert.deepEqual(history.map(row => ({ ...row })), [{ state: 'promoted', taskId: before?.lastTaskId }]);
    assert.equal(store.getTask(project.id, before!.lastTaskId!)?.state, 'queued');
    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, '2026-06-04T09:00:00.000Z'), 0);
    store.releasePersonalAgentDaemon(instanceId);
  } finally { store.close(); }
});

test('last representable recurring date records its task and ends cleanly at the calendar ceiling', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Recurring date ceiling');
    const agent = store.createPersonalAgent(project.id, { name: 'Calendar helper', goal: 'End safely at the supported date limit' });
    const schedule = store.createPersonalAgentSchedule(project.id, agent.id, input({
      localDateTime: '9999-12-31T09:00', timeZone: 'UTC', disambiguation: 'earlier', recurrence: { frequency: 'daily' }
    }), 'last-representable-day').schedule;
    const instanceId = enableDaemon(store);
    store.db.prepare(`UPDATE personal_agent_daemon_runtime SET lease_expires_at=? WHERE instance_id=?`)
      .run('9999-12-31T23:59:59.999Z', instanceId);

    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, '9999-12-31T09:00:00.000Z'), 1);
    const ended = store.listPersonalAgentSchedules(project.id, agent.id)?.schedules[0];
    assert.equal(ended?.id, schedule.id);
    assert.equal(ended?.state, 'disabled');
    assert.equal(ended?.terminalReason, 'date-range-exhausted');
    assert.equal(ended?.occurrenceCount, 1);
    assert.ok(ended?.lastTaskId);
    assert.equal(store.getTask(project.id, ended.lastTaskId)?.objective, schedule.objective);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
    store.releasePersonalAgentDaemon(instanceId);
  } finally { store.close(); }
});

test('schedule migration from schema 42 preserves project and agent rows', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-personal-agent-schedule-migration-'));
  const path = join(directory, 'store.db');
  let store: Store | undefined = new Store(path);
  try {
    const project = store.createProject('Preserve across schedule migration');
    const agent = store.createPersonalAgent(project.id, { name: 'Migrated helper', goal: 'Keep profile data' });
    store.close(); store = undefined;
    const schema42 = new DatabaseSync(path);
    schema42.exec(`DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX IF EXISTS personal_agent_schedules_due;
      DROP INDEX IF EXISTS personal_agent_schedules_history;
      DROP INDEX IF EXISTS personal_agent_schedule_occurrences_history;
      DROP INDEX IF EXISTS personal_agent_schedule_occurrences_task;
      DROP TABLE IF EXISTS personal_agent_schedule_occurrences;
      DROP INDEX IF EXISTS personal_agent_schedules_project_identity;
      DROP INDEX IF EXISTS tasks_project_identity;
      DROP TABLE IF EXISTS personal_agent_schedules;
      DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=42;`);
    schema42.close();

    store = new Store(path);
    assert.equal(Number((store.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), DATABASE_SCHEMA_VERSION);
    assert.equal(store.getPersonalAgent(project.id, agent.id)?.name, 'Migrated helper');
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.deepEqual(store.listPersonalAgentSchedules(project.id, agent.id)?.schedules, []);
  } finally { store?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('schema 45 to current migration preserves existing one-time schedules', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-personal-agent-schedule-v45-'));
  const path = join(directory, 'store.db');
  let store: Store | undefined = new Store(path);
  try {
    const project = store.createProject('Preserve one-time schedules');
    const agent = store.createPersonalAgent(project.id, { name: 'Legacy helper', goal: 'Keep existing one-time schedules' });
    const created = store.createPersonalAgentSchedule(project.id, agent.id, input({
      localDateTime: '2026-12-30T09:00', timeZone: 'UTC'
    }), 'legacy-one-time').schedule;
    store.close(); store = undefined;

    const schema45 = new DatabaseSync(path);
    schema45.exec(`DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX IF EXISTS personal_agent_schedule_occurrences_history;
      DROP INDEX IF EXISTS personal_agent_schedule_occurrences_task;
      DROP TABLE IF EXISTS personal_agent_schedule_occurrences;
      DROP INDEX IF EXISTS personal_agent_schedules_project_identity;
      DROP INDEX IF EXISTS tasks_project_identity;
      ALTER TABLE personal_agent_schedules DROP COLUMN terminal_reason;
      ALTER TABLE personal_agent_schedules DROP COLUMN recurrence_json;
      ALTER TABLE personal_agent_schedules DROP COLUMN next_local_datetime;
      ALTER TABLE personal_agent_schedules DROP COLUMN occurrence_index;
      DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=45;`);
    schema45.close();

    store = new Store(path);
    assert.equal(Number((store.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), DATABASE_SCHEMA_VERSION);
    const migrated = store.listPersonalAgentSchedules(project.id, agent.id)?.schedules[0];
    assert.equal(migrated?.id, created.id);
    assert.equal(migrated?.state, 'scheduled');
    assert.equal(migrated?.recurrence, null);
    assert.equal(migrated?.occurrenceIndex, 0);
    assert.equal(migrated?.occurrenceCount, 0);
    assert.equal(migrated?.dueAt, created.dueAt);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { store?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('schema 46 to current migration preserves recurring occurrence history with safe defaults', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-personal-agent-schedule-v46-'));
  const path = join(directory, 'store.db');
  let store: Store | undefined = new Store(path);
  try {
    const project = store.createProject('Preserve recurring occurrence history');
    const agent = store.createPersonalAgent(project.id, { name: 'Recurring helper', goal: 'Keep occurrence history' });
    const localDateTime = new Date(Date.now() + 10 * 60_000).toISOString().slice(0, 16);
    const schedule = store.createPersonalAgentSchedule(project.id, agent.id, {
      objective: 'Review one recurring update', localDateTime, timeZone: 'UTC', disambiguation: 'earlier',
      recurrence: { frequency: 'daily' }, misfirePolicy: 'run_once', backgroundAllowed: false
    }, 'v46-recurring-history').schedule;
    setDueAt(store, schedule.id, new Date(Date.now() - 1_000).toISOString());
    const instanceId = enableDaemon(store);
    assert.equal(store.promoteDuePersonalAgentSchedules(instanceId, new Date().toISOString()), 1);
    const before = store.listPersonalAgentSchedules(project.id, agent.id)?.schedules[0];
    assert.equal(before?.occurrenceCount, 1);
    assert.ok(before?.lastTaskId);
    store.close(); store = undefined;

    const schema46 = new DatabaseSync(path);
    schema46.exec(`DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; ALTER TABLE personal_agent_schedule_occurrences DROP COLUMN coalesced_through_local_datetime;
      ALTER TABLE personal_agent_schedule_occurrences DROP COLUMN coalesced_count;
      ALTER TABLE personal_agent_schedules DROP COLUMN terminal_reason;
      DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=46;`);
    schema46.close();

    store = new Store(path);
    const after = store.listPersonalAgentSchedules(project.id, agent.id)?.schedules[0];
    assert.equal(Number((store.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), DATABASE_SCHEMA_VERSION);
    assert.equal(after?.id, schedule.id);
    assert.equal(after?.state, 'scheduled');
    assert.equal(after?.occurrenceCount, 1);
    assert.equal(after?.lastTaskId, before?.lastTaskId);
    assert.equal(after?.terminalReason, null);
    assert.equal(Number((store.db.prepare(`SELECT coalesced_count FROM personal_agent_schedule_occurrences WHERE schedule_id=?`)
      .get(schedule.id) as { coalesced_count: number }).coalesced_count), 0);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
    store.releasePersonalAgentDaemon(instanceId);
  } finally { store?.close(); rmSync(directory, { recursive: true, force: true }); }
});
