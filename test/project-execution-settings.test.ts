import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/storage.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { createApi } from '../src/api.js';
import { assertProjectCodexAllowed, getProjectExecutionSettings, projectNativeStepLimit, setProjectExecutionSettings } from '../src/project-execution-settings.js';

test('execution settings are bounded, revisioned, persistent and isolated', () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-execution-settings-'));
  const path = join(dir, 'store.db');
  let store = new Store(path);
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    assert.deepEqual(getProjectExecutionSettings(store.db, a.id), { maxSteps: 12, revision: 0, updatedAt: null });
    assert.equal(getProjectExecutionSettings(store.db, 'missing'), undefined);
    assert.equal(projectNativeStepLimit(store.db, a.id), 6);
    assert.doesNotThrow(() => assertProjectCodexAllowed(store.db, a.id));
    for (const input of [{ maxSteps: 0, revision: 0 }, { maxSteps: 13, revision: 0 },
      { maxSteps: 2.5, revision: 0 }, { maxSteps: 2, revision: -1 }, { maxSteps: 2, revision: 0, extra: true }]) {
      assert.throws(() => setProjectExecutionSettings(store.db, a.id, input), /INVALID_PROJECT_EXECUTION_SETTINGS/u);
    }
    const update = { maxSteps: 2, revision: 0 };
    assert.equal(setProjectExecutionSettings(store.db, a.id, update)?.revision, 1);
    assert.equal(setProjectExecutionSettings(store.db, a.id, update), null);
    assert.equal(setProjectExecutionSettings(store.db, a.id, { maxSteps: 2, revision: 1 })?.revision, 1);
    assert.equal(store.events(a.id).filter(event => event.type === 'project.execution-settings-updated').length, 1);
    assert.equal(projectNativeStepLimit(store.db, a.id, 1), 1);
    assert.equal(projectNativeStepLimit(store.db, a.id, 12), 2);
    assert.throws(() => assertProjectCodexAllowed(store.db, a.id), /PROJECT_EXECUTION_ENGINE_RESTRICTED/u);
    assert.doesNotThrow(() => assertProjectCodexAllowed(store.db, b.id));
    store.close(); store = new Store(path);
    assert.equal(getProjectExecutionSettings(store.db, a.id)?.maxSteps, 2);
    assert.equal(getProjectExecutionSettings(store.db, b.id)?.revision, 0);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('native harness honors the project ceiling and changes made during inference', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Bounded');
    const task = store.createTask(project.id, 'Continue working');
    setProjectExecutionSettings(store.db, project.id, { maxSteps: 3, revision: 0 });
    let calls = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        calls++;
        if (calls === 1) setProjectExecutionSettings(store.db, project.id, { maxSteps: 1, revision: 1 });
        return Response.json({ choices: [{ message: { content: 'Still working.' } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry);
    const result = await harness.runNext(project.id, { privacy: 'local-only', taskId: task.id, maxSteps: 12 }, () => {});
    assert.equal(calls, 1);
    assert.equal(result?.state, 'blocked');
    assert.match(result?.evidence ?? '', /TASK_PLAN_STEP_LIMIT/u);
  } finally { store.close(); }
});

test('authenticated settings API validates revisions and denies unbounded Codex before provider use', async () => {
  const store = new Store(':memory:');
  const token = 'project-execution-test-token-000000000000000';
  const registry = new ModelRegistry([], (async () => { throw new Error('Unexpected provider access'); }) as typeof fetch);
  const app = createApi(store, token, registry, undefined, new Harness(store, registry));
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const request = (path: string, method = 'GET', body?: unknown) => app.request(path, { method, headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  try {
    const project = store.createProject('API');
    const base = `/v1/projects/${project.id}`;
    assert.equal((await app.request(`${base}/execution-settings`)).status, 401);
    assert.equal((await request('/v1/projects/missing/execution-settings')).status, 404);
    assert.equal((await request(`${base}/execution-settings`, 'PUT', { maxSteps: 0, revision: 0 })).status, 400);
    const update = { maxSteps: 2, revision: 0 };
    assert.equal((await request(`${base}/execution-settings`, 'PUT', update)).status, 200);
    assert.equal((await request(`${base}/execution-settings`, 'PUT', update)).status, 409);
    const task = store.createTask(project.id, 'Review code');
    const response = await request(`${base}/tasks/run-next`, 'POST', { privacy: 'cloud-assisted', engine: 'codex-app-server', taskId: task.id });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'PROJECT_EXECUTION_ENGINE_RESTRICTED' });
    assert.equal(store.getTask(project.id, task.id)?.state, 'queued');
    const harness = new Harness(store, registry);
    await assert.rejects(harness.runNext(project.id, { privacy: 'cloud-assisted', engine: 'codex-app-server', taskId: task.id }, () => {}), /PROJECT_EXECUTION_ENGINE_RESTRICTED/u);
  } finally { app.dispose(); store.close(); }
});
