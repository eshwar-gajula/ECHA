import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

const token = 'personal-agent-test-token-that-is-at-least-32-characters';
const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

test('personal-agent profiles and task histories are authenticated and isolated by project and agent', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Personal agents');
  const otherProject = store.createProject('Other project');
  const app = createApi(store, token);
  const base = `/v1/projects/${project.id}/personal-agents`;
  const otherBase = `/v1/projects/${otherProject.id}/personal-agents`;
  try {
    assert.equal((await app.request(base)).status, 401);
    const firstResponse = await app.request(base, { method: 'POST', headers: auth,
      body: JSON.stringify({ name: 'Research companion', goal: 'Track evidence for this project', personality: 'Careful and concise' }) });
    assert.equal(firstResponse.status, 201);
    const first = (await firstResponse.json() as { agent: Record<string, unknown> }).agent;
    assert.equal(first.projectId, project.id);
    assert.equal(first.privacy, 'local-only');
    assert.equal(first.state, 'active');
    assert.equal(first.instructions, '');
    assert.equal(typeof first.createdAt, 'string');
    assert.equal(typeof first.updatedAt, 'string');
    assert.equal('toolGrants' in first, false);

    const secondResponse = await app.request(base, { method: 'POST', headers: auth,
      body: JSON.stringify({ name: 'Build companion', goal: 'Keep build tasks isolated', instructions: 'Prefer small verified changes' }) });
    assert.equal(secondResponse.status, 201);
    const second = (await secondResponse.json() as { agent: { id: string } }).agent;
    assert.notEqual(first.id, second.id);

    const wrongContract = await app.request(base, { method: 'POST', headers: auth,
      body: JSON.stringify({ name: 'Invalid', goal: 'Test', unexpectedPermission: true }) });
    assert.equal(wrongContract.status, 400);

    const firstTaskResponse = await app.request(`${base}/${first.id}/tasks`, { method: 'POST', headers: { ...auth, 'idempotency-key': 'research-1' },
      body: JSON.stringify({ objective: 'Compare two project approaches' }) });
    assert.equal(firstTaskResponse.status, 201);
    const firstTask = (await firstTaskResponse.json() as { task: { id: string; objective: string; personalAgentContextSnapshot: { name: string; goal: string; privacy: string } } }).task;
    assert.deepEqual(firstTask.personalAgentContextSnapshot, { name: 'Research companion', goal: 'Track evidence for this project', personality: 'Careful and concise', instructions: '', privacy: 'local-only' });
    const retry = await app.request(`${base}/${first.id}/tasks`, { method: 'POST', headers: { ...auth, 'idempotency-key': 'research-1' },
      body: JSON.stringify({ objective: firstTask.objective }) });
    assert.equal(retry.status, 201);
    assert.deepEqual(((await retry.json()) as { task: { id: string; personalAgentContextSnapshot: { goal: string; privacy: string } } }).task.personalAgentContextSnapshot,
      firstTask.personalAgentContextSnapshot);
    const secondTaskResponse = await app.request(`${base}/${second.id}/tasks`, { method: 'POST', headers: auth,
      body: JSON.stringify({ objective: 'Review the build configuration' }) });
    assert.equal(secondTaskResponse.status, 201);
    const secondTask = (await secondTaskResponse.json() as { task: { id: string } }).task;
    const firstTaskRecord = store.getTask(project.id, firstTask.id)!;
    store.transitionTask(project.id, firstTaskRecord.id, firstTaskRecord.revision, 'paused');
    const standaloneTask = store.createTask(project.id, 'Keep ordinary tasks out of the agent activity summary');
    store.updatePersonalAgent(project.id, String(first.id), { name: 'Renamed research companion' });
    const otherProjectAgent = store.createPersonalAgent(otherProject.id, { name: 'Other project agent', goal: 'Remain project isolated' });
    store.createPersonalAgentTask(otherProject.id, otherProjectAgent.id, 'Do not leak this task into another project');

    const unauthorizedActivity = await app.request(`/v1/projects/${project.id}/personal-agent-activity`);
    assert.equal(unauthorizedActivity.status, 401);
    const agentActivityResponse = await app.request(`/v1/projects/${project.id}/personal-agent-activity`, { headers: auth });
    assert.equal(agentActivityResponse.status, 200);
    const agentActivity = await agentActivityResponse.json() as { items: Array<Record<string, unknown>>; truncated: boolean };
    assert.equal(agentActivity.truncated, false);
    assert.deepEqual(agentActivity.items.map(item => item.agentName).sort(), ['Build companion', 'Research companion']);
    assert.equal(agentActivity.items.find(item => item.taskId === firstTask.id)?.state, 'paused',
      'paused personal-agent work remains visible in the project Activity response');
    assert.equal(agentActivity.items.some(item => item.taskId === standaloneTask.id), false);
    assert.equal(JSON.stringify(agentActivity).includes('Do not leak this task'), false);
    for (const item of agentActivity.items) assert.deepEqual(Object.keys(item).sort(), ['agentName', 'state', 'taskId', 'updatedAt']);
    assert.equal((await app.request('/v1/projects/missing-project/personal-agent-activity', { headers: auth })).status, 404);

    const firstHistory = await app.request(`${base}/${first.id}/tasks`, { headers: auth });
    const secondHistory = await app.request(`${base}/${second.id}/tasks`, { headers: auth });
    const firstHistoryTasks = ((await firstHistory.json()) as { tasks: Array<{ id: string; personalAgentContextSnapshot: unknown }> }).tasks;
    assert.deepEqual(firstHistoryTasks.map(task => task.id), [firstTask.id]);
    assert.deepEqual(firstHistoryTasks[0].personalAgentContextSnapshot, firstTask.personalAgentContextSnapshot);
    assert.deepEqual(((await secondHistory.json()) as { tasks: Array<{ id: string }> }).tasks.map(task => task.id), [secondTask.id]);
    assert.equal(store.getPersonalAgentForTask(project.id, firstTask.id)?.id, first.id);
    assert.equal(store.getPersonalAgentForTask(project.id, secondTask.id)?.id, second.id);

    assert.equal((await app.request(`${otherBase}/${first.id}`, { headers: auth })).status, 404);
    assert.equal((await app.request(`${otherBase}/${first.id}`, { method: 'PATCH', headers: auth,
      body: JSON.stringify({ goal: 'Try to cross a boundary' }) })).status, 404);
    assert.equal((await app.request(`${otherBase}/${first.id}/tasks`, { headers: auth })).status, 404);
    const crossProjectLink = await app.request(`${otherBase}/${first.id}/tasks`, { method: 'POST', headers: auth,
      body: JSON.stringify({ objective: 'Attempt cross-project association' }) });
    assert.equal(crossProjectLink.status, 404);
    const foreignTask = store.createTask(otherProject.id, 'Project-owned standalone task');
    assert.throws(() => store.db.prepare(`INSERT INTO personal_agent_tasks(project_id,agent_id,task_id,created_at,profile_snapshot_json) VALUES(?,?,?,?,?)`)
      .run(otherProject.id, first.id, foreignTask.id, new Date().toISOString(), JSON.stringify({ name: 'A', goal: 'B', personality: '', instructions: '', privacy: 'local-only' })), /FOREIGN KEY constraint failed/);
    const all = await app.request(base, { headers: auth });
    assert.deepEqual(((await all.json()) as { agents: Array<{ id: string }> }).agents.map(agent => agent.id).sort(), [first.id, second.id].sort());

    const openapi = await (await app.request('/v1/openapi.json', { headers: auth })).json() as { paths: Record<string, unknown>; security: unknown[] };
    assert.ok('/v1/projects/{projectId}/personal-agents' in openapi.paths);
    assert.ok('/v1/projects/{projectId}/personal-agent-activity' in openapi.paths);
    assert.ok('/v1/projects/{projectId}/personal-agents/{agentId}/tasks' in openapi.paths);
    const agentPatch = openapi.paths['/v1/projects/{projectId}/personal-agents/{agentId}'] as { patch: { responses: Record<string, unknown> } };
    const patchResponse = agentPatch.patch.responses['200'] as { content: { 'application/json': { schema: { properties: Record<string, unknown> } } } };
    assert.ok('cancellationRequested' in patchResponse.content['application/json'].schema.properties);
    assert.deepEqual(openapi.security, [{ bearerAuth: [] }]);
  } finally { app.dispose(); store.close(); }
});

test('personal-agent activity summaries are bounded and return nonterminal linked work', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Bounded agent activity');
    const agent = store.createPersonalAgent(project.id, { name: 'Bounded agent', goal: 'Keep activity concise' });
    const first = store.createPersonalAgentTask(project.id, agent.id, 'First active task');
    const second = store.createPersonalAgentTask(project.id, agent.id, 'Second active task');
    const completed = store.createPersonalAgentTask(project.id, agent.id, 'Completed work');
    store.transitionTask(project.id, completed.id, completed.revision, 'cancelled');
    const paused = store.createPersonalAgentTask(project.id, agent.id, 'Paused personal-agent work');
    store.transitionTask(project.id, paused.id, paused.revision, 'paused');
    assert.equal(store.listProjectPersonalAgentTaskActivity(project.id, 10)?.items.find(item => item.taskId === paused.id)?.state, 'paused');
    const summary = store.listProjectPersonalAgentTaskActivity(project.id, 1);
    assert.ok(summary);
    assert.equal(summary.items.length, 1);
    assert.equal(summary.truncated, true);
    assert.equal(summary.items[0]?.agentName, 'Bounded agent');
    assert.ok([first.id, second.id, paused.id].includes(summary.items[0]!.taskId));
    assert.equal(store.listProjectPersonalAgentTaskActivity('missing-project'), undefined);
  } finally { store.close(); }
});

test('personal-agent profile updates and task associations survive Store restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-personal-agent-restart-'));
  const path = join(directory, 'store.db');
  let store = new Store(path);
  const project = store.createProject('Durable profile');
  const app = createApi(store, token);
  try {
    const created = await app.request(`/v1/projects/${project.id}/personal-agents`, { method: 'POST', headers: auth,
      body: JSON.stringify({ name: 'Daily planner', goal: 'Organize work without losing context', personality: 'Direct', instructions: 'Keep private data local' }) });
    const agent = (await created.json() as { agent: { id: string; createdAt: string } }).agent;
    const linked = await app.request(`/v1/projects/${project.id}/personal-agents/${agent.id}/tasks`, { method: 'POST', headers: auth,
      body: JSON.stringify({ objective: 'Prepare tomorrow’s task list' }) });
    const task = (await linked.json() as { task: { id: string; personalAgentContextSnapshot: { goal: string; privacy: string; instructions: string } } }).task;
    assert.equal(task.personalAgentContextSnapshot.goal, 'Organize work without losing context');
    assert.equal(task.personalAgentContextSnapshot.privacy, 'local-only');
    const updatedResponse = await app.request(`/v1/projects/${project.id}/personal-agents/${agent.id}`, { method: 'PATCH', headers: auth,
      body: JSON.stringify({ goal: 'Plan the next day using project context', personality: 'Calm, clear and concise', privacy: 'cloud-assisted' }) });
    assert.equal(updatedResponse.status, 200);
    const updated = (await updatedResponse.json() as { agent: { updatedAt: string; goal: string } }).agent;
    assert.equal(updated.goal, 'Plan the next day using project context');
    app.dispose(); store.close();

    store = new Store(path);
    const reopened = createApi(store, token);
    try {
      const fetched = await reopened.request(`/v1/projects/${project.id}/personal-agents/${agent.id}`, { headers: auth });
      assert.equal(fetched.status, 200);
      const persisted = (await fetched.json() as { agent: { id: string; createdAt: string; updatedAt: string; goal: string; personality: string; instructions: string; privacy: string } }).agent;
      assert.equal(persisted.id, agent.id);
      assert.equal(persisted.createdAt, agent.createdAt);
      assert.equal(persisted.updatedAt, updated.updatedAt);
      assert.equal(persisted.goal, 'Plan the next day using project context');
      assert.equal(persisted.personality, 'Calm, clear and concise');
      assert.equal(persisted.instructions, 'Keep private data local');
      assert.equal(persisted.privacy, 'cloud-assisted');
      assert.equal(store.getPersonalAgentForTask(project.id, task.id)?.id, agent.id);
      const history = await reopened.request(`/v1/projects/${project.id}/personal-agents/${agent.id}/tasks`, { headers: auth });
      const savedTasks = ((await history.json()) as { tasks: Array<{ id: string; personalAgentContextSnapshot: { goal: string; privacy: string; instructions: string } }> }).tasks;
      assert.deepEqual(savedTasks.map(item => item.id), [task.id]);
      assert.deepEqual(savedTasks[0].personalAgentContextSnapshot, task.personalAgentContextSnapshot);
    } finally { reopened.dispose(); }
  } finally { app.dispose(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('schema 38 upgrades to project-isolated personal-agent storage without losing tasks', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-personal-agent-migration-'));
  const path = join(directory, 'store.db');
  let store: Store | undefined = new Store(path);
  try {
    const project = store.createProject('Schema 38 project');
    const task = store.createTask(project.id, 'Preserve this task through the profile migration');
    store.close();
    store = undefined;

    const schema38 = new DatabaseSync(path);
    schema38.exec(`DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX IF EXISTS personal_agent_tasks_history;
      DROP TABLE IF EXISTS personal_agent_tasks;
      DROP INDEX IF EXISTS personal_agents_project_updated;
      DROP TABLE IF EXISTS personal_agents;
      DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=38;`);
    schema38.close();

    store = new Store(path);
    assert.equal(Number((store.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), DATABASE_SCHEMA_VERSION);
    assert.equal(store.getTask(project.id, task.id)?.objective, task.objective);
    const agent = store.createPersonalAgent(project.id, { name: 'Migrated profile', goal: 'Keep linked work isolated' });
    const linkedTask = store.createPersonalAgentTask(project.id, agent.id, 'Create post-migration work');
    assert.equal(store.getPersonalAgentForTask(project.id, linkedTask.id)?.id, agent.id);
  } finally { store?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('schema 39 upgrades existing personal-agent task links with an immutable profile snapshot', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-personal-agent-snapshot-migration-'));
  const path = join(directory, 'store.db');
  let store: Store | undefined = new Store(path);
  try {
    const project = store.createProject('Schema 39 project');
    const agent = store.createPersonalAgent(project.id, { name: 'Release helper', goal: 'Keep deployment work private' });
    const task = store.createPersonalAgentTask(project.id, agent.id, 'Check the release package');
    store.updatePersonalAgent(project.id, agent.id, { goal: 'Review release evidence', privacy: 'cloud-assisted' });
    store.close(); store = undefined;

    const schema39 = new DatabaseSync(path);
    schema39.exec('DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; ALTER TABLE personal_agent_tasks DROP COLUMN profile_snapshot_json; DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=39;');
    schema39.close();

    store = new Store(path);
    assert.equal(Number((store.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), DATABASE_SCHEMA_VERSION);
    const migratedTask = store.listPersonalAgentTasks(project.id, agent.id)?.find(item => item.id === task.id);
    assert.deepEqual(migratedTask?.personalAgentContextSnapshot, {
      name: 'Release helper', goal: 'Review release evidence', personality: '', instructions: '', privacy: 'cloud-assisted'
    });
  } finally { store?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('schema 40 enables background-agent storage safely with opt-in and task permissions off', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-background-daemon-migration-'));
  const path = join(directory, 'store.db');
  let store: Store | undefined = new Store(path);
  try {
    const project = store.createProject('Schema 40 daemon migration');
    const agent = store.createPersonalAgent(project.id, { name: 'Local helper', goal: 'Keep authorized work local' });
    const task = store.createPersonalAgentTask(project.id, agent.id, 'Resume this task only after explicit permission');
    store.close(); store = undefined;

    const schema40 = new DatabaseSync(path);
    schema40.exec(`DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP TABLE personal_agent_daemon_runtime;
      DROP TABLE personal_agent_daemon_settings;
      ALTER TABLE personal_agent_tasks DROP COLUMN background_allowed;
      DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=40;`);
    schema40.close();

    store = new Store(path);
    assert.equal(Number((store.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), DATABASE_SCHEMA_VERSION);
    assert.equal(store.getTask(project.id, task.id)?.objective, task.objective);
    assert.equal(store.listPersonalAgentTasks(project.id, agent.id)?.[0]?.personalAgentBackgroundAllowed, false);
    assert.deepEqual(store.getPersonalAgentDaemonStatus(), {
      enabled: false, running: false, activeTaskId: null, activeProjectId: null, lastHeartbeatAt: null,
      errorCode: null, authorizedQueuedTasks: 0
    });
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { store?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('schema 41 adds fenced active-task status without losing daemon opt-in or task grants', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-background-daemon-runtime-migration-'));
  const path = join(directory, 'store.db');
  let store: Store | undefined = new Store(path);
  try {
    const project = store.createProject('Schema 41 daemon runtime migration');
    const agent = store.createPersonalAgent(project.id, { name: 'Local helper', goal: 'Preserve a user grant' });
    const task = store.createPersonalAgentTask(project.id, agent.id, 'Keep this explicit background grant');
    store.setPersonalAgentTaskBackgroundAllowed(project.id, agent.id, task.id, true);
    store.setPersonalAgentDaemonEnabled(true);
    store.close(); store = undefined;

    const schema41 = new DatabaseSync(path);
    schema41.exec(`DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; ALTER TABLE personal_agent_daemon_runtime DROP COLUMN active_lease_id;
      ALTER TABLE personal_agent_daemon_runtime DROP COLUMN active_task_id;
      ALTER TABLE personal_agent_daemon_runtime DROP COLUMN active_project_id;
      DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=41;`);
    schema41.close();

    store = new Store(path);
    assert.equal(Number((store.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), DATABASE_SCHEMA_VERSION);
    assert.equal(store.personalAgentDaemonEnabled(), true);
    assert.equal(store.listPersonalAgentTasks(project.id, agent.id)?.[0]?.personalAgentBackgroundAllowed, true);
    assert.equal(store.getPersonalAgentDaemonStatus().activeTaskId, null);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { store?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('paused and archived personal agents cannot add or run linked tasks until active', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Agent lifecycle');
    const agent = store.createPersonalAgent(project.id, { name: 'Paused agent', goal: 'Handle bounded tasks' });
    const task = store.createPersonalAgentTask(project.id, agent.id, 'Wait while the agent is paused');
    const paused = store.updatePersonalAgent(project.id, agent.id, { state: 'paused' });
    assert.equal(paused.state, 'paused');
    assert.equal(store.claimTaskRunLease(project.id, task.id), undefined);
    assert.throws(() => store.createPersonalAgentTask(project.id, agent.id, 'Do not queue while paused'), /PERSONAL_AGENT_NOT_ACTIVE/);
    store.updatePersonalAgent(project.id, agent.id, { state: 'active' });
    assert.equal(store.claimTaskRunLease(project.id, task.id)?.task.state, 'running');
    const archived = store.updatePersonalAgent(project.id, agent.id, { state: 'archived' });
    assert.equal(archived.state, 'archived');
    assert.throws(() => store.createPersonalAgentTask(project.id, agent.id, 'Do not queue after archive'), /PERSONAL_AGENT_NOT_ACTIVE/);
    assert.equal(store.updatePersonalAgent(project.id, agent.id, { state: 'active' }).state, 'active');
  } finally { store.close(); }
});

test('pausing or archiving an agent requests cancellation of its active linked task and reports the result', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Pause active agent work');
  const agent = store.createPersonalAgent(project.id, { name: 'Local helper', goal: 'Keep the current task bounded' });
  const task = store.createPersonalAgentTask(project.id, agent.id, 'Work in progress');
  assert.ok(store.claimTaskRunLease(project.id, task.id));
  const cancelled: string[] = [];
  const harness = { cancel: (taskId: string) => { cancelled.push(taskId); return true; } } as unknown as Harness;
  const app = createApi(store, token, undefined, undefined, harness);
  try {
    const response = await app.request(`/v1/projects/${project.id}/personal-agents/${agent.id}`, { method: 'PATCH', headers: auth,
      body: JSON.stringify({ state: 'paused' }) });
    assert.equal(response.status, 200);
    const result = await response.json() as { agent: { state: string }; cancellationRequested: boolean };
    assert.equal(result.agent.state, 'paused');
    assert.equal(result.cancellationRequested, true);
    assert.deepEqual(cancelled, [task.id]);
    const archiveResponse = await app.request(`/v1/projects/${project.id}/personal-agents/${agent.id}`, { method: 'PATCH', headers: auth,
      body: JSON.stringify({ state: 'archived' }) });
    assert.equal(archiveResponse.status, 200);
    const archived = await archiveResponse.json() as { agent: { state: string }; cancellationRequested: boolean };
    assert.equal(archived.agent.state, 'archived');
    assert.equal(archived.cancellationRequested, true);
    assert.deepEqual(cancelled, [task.id, task.id]);
  } finally { app.dispose(); store.close(); }
});

test('a current local-only profile clamps an older cloud snapshot without rewriting task history', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Privacy policy ceiling');
    const agent = store.createPersonalAgent(project.id, { name: 'Research helper', goal: 'Use the saved profile', privacy: 'cloud-assisted' });
    const task = store.createPersonalAgentTask(project.id, agent.id, 'Complete this task with the local provider');
    const savedSnapshot = task.personalAgentContextSnapshot;
    assert.equal(savedSnapshot?.privacy, 'cloud-assisted');
    store.updatePersonalAgent(project.id, agent.id, { privacy: 'local-only' });

    let cloudRequests = 0;
    let localRequests = 0;
    const registry = new ModelRegistry([
      { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' },
      { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://cloud.example/v1', apiKey: 'fixture' }
    ], (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/models')) return Response.json({ data: [{ id: url.includes('cloud.example') ? 'cloud-model' : 'local-model', capabilities: ['chat', 'tools'] }] });
      if (url.includes('cloud.example')) cloudRequests++;
      else localRequests++;
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
        name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'Completed with the local provider' })
      } }] } }] });
    }) as typeof fetch);

    const result = await new Harness(store, registry).runNext(project.id,
      { privacy: 'cloud-assisted', taskId: task.id }, () => {});
    assert.equal(result?.state, 'verifying');
    assert.equal(cloudRequests, 0);
    assert.equal(localRequests, 1);
    assert.deepEqual(store.listPersonalAgentTasks(project.id, agent.id)?.[0]?.personalAgentContextSnapshot, savedSnapshot);
  } finally { store.close(); }
});

// Three independent cancellations each wait for the 1-second durable-policy
// heartbeat. Allow scheduling and SQLite contention in the concurrent suite.
test('another Harness instance observes durable pause and archive policy while inference is active', { timeout: 30_000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-personal-agent-cross-harness-'));
  const path = join(directory, 'store.db');
  let runnerStore: Store | undefined = new Store(path);
  let observerStore: Store | undefined;
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = runnerStore.createProject('Cross-process policy polling');
    observerStore = new Store(path);
    let signalModelStarted!: () => void;
    let modelStarted = new Promise<void>(resolve => { signalModelStarted = resolve; });
    let abortedRequests = 0;
    let cloudRequests = 0;
    let abortedCloudRequests = 0;
    const registry = new ModelRegistry([
      { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' },
      { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://cloud.example/v1', apiKey: 'fixture' }
    ],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/models')) return Response.json({ data: [{ id: url.includes('cloud.example') ? 'cloud-model' : 'local-model', capabilities: ['chat', 'tools'] }] });
        const isCloud = url.includes('cloud.example');
        if (isCloud) cloudRequests++;
        signalModelStarted();
        return await new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (!signal) { reject(new Error('Expected an abortable inference request')); return; }
          if (signal.aborted) { reject(signal.reason); return; }
          signal.addEventListener('abort', () => {
            abortedRequests++;
            if (isCloud) abortedCloudRequests++;
            reject(signal.reason);
          }, { once: true });
        });
      }) as typeof fetch);
    const runner = new Harness(runnerStore, registry);
    const observer = new Harness(observerStore, registry);
    app = createApi(observerStore, token, undefined, undefined, observer);

    for (const state of ['paused', 'archived'] as const) {
      modelStarted = new Promise<void>(resolve => { signalModelStarted = resolve; });
      const agent = runnerStore.createPersonalAgent(project.id, { name: `Agent ${state}`, goal: 'Stop on lifecycle changes' });
      const task = runnerStore.createPersonalAgentTask(project.id, agent.id, `Wait for the ${state} policy`);
      const run = runner.runNext(project.id, { privacy: 'local-only', taskId: task.id }, () => {});
      await modelStarted;

      const response = await app.request(`/v1/projects/${project.id}/personal-agents/${agent.id}`, {
        method: 'PATCH', headers: auth, body: JSON.stringify({ state })
      });
      assert.equal(response.status, 200);
      const update = await response.json() as { agent: { state: string }; cancellationRequested: boolean };
      assert.equal(update.agent.state, state);
      assert.equal(update.cancellationRequested, true);

      const result = await run;
      assert.equal(result?.state, 'cancelled');
      assert.match(result?.evidence ?? '', new RegExp(state));
    }

    modelStarted = new Promise<void>(resolve => { signalModelStarted = resolve; });
    const cloudAgent = runnerStore.createPersonalAgent(project.id, {
      name: 'Cloud-enabled helper', goal: 'Use a cloud model only while permitted', privacy: 'cloud-assisted'
    });
    const cloudTask = runnerStore.createPersonalAgentTask(project.id, cloudAgent.id, 'Wait for policy revocation');
    const originalSnapshot = cloudTask.personalAgentContextSnapshot;
    const cloudRun = runner.runNext(project.id, { privacy: 'cloud-assisted', providerId: 'cloud', taskId: cloudTask.id }, () => {});
    await modelStarted;
    const privacyResponse = await app.request(`/v1/projects/${project.id}/personal-agents/${cloudAgent.id}`, {
      method: 'PATCH', headers: auth, body: JSON.stringify({ privacy: 'local-only' })
    });
    assert.equal(privacyResponse.status, 200);
    assert.equal((await privacyResponse.json() as { cancellationRequested: boolean }).cancellationRequested, true);
    const cloudResult = await cloudRun;
    assert.equal(cloudResult?.state, 'cancelled');
    assert.match(cloudResult?.evidence ?? '', /local-only/i);
    assert.equal(cloudRequests, 1);
    assert.equal(abortedCloudRequests, 1);
    assert.deepEqual(runnerStore.listPersonalAgentTasks(project.id, cloudAgent.id)?.[0]?.personalAgentContextSnapshot, originalSnapshot);
    assert.equal(abortedRequests, 3);
  } finally {
    app?.dispose();
    observerStore?.close();
    runnerStore?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
