import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';
import { Store } from '../src/storage.js';
import { Value } from 'typebox/value';

const token = 'codex-engine-api-test-token-long-enough';

test('Codex Engineering API requires an explicit cloud-assisted exact task and authorized workspace', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Codex API');
    const app = createApi(store, token, new ModelRegistry([]), undefined, new Harness(store, new ModelRegistry([])));
    const url = `/v1/projects/${project.id}/tasks/run-next`;
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

    const localOnly = await app.request(url, { method: 'POST', headers, body: JSON.stringify({ engine: 'codex-app-server', privacy: 'local-only' }) });
    assert.equal(localOnly.status, 400);
    assert.deepEqual(await localOnly.json(), { error: 'CODEX_REQUIRES_CLOUD_ASSISTED' });

    const missingTask = await app.request(url, { method: 'POST', headers, body: JSON.stringify({ engine: 'codex-app-server', privacy: 'cloud-assisted' }) });
    assert.equal(missingTask.status, 400);
    assert.deepEqual(await missingTask.json(), { error: 'CODEX_EXACT_TASK_REQUIRED' });

    const missingWorkspace = await app.request(url, { method: 'POST', headers, body: JSON.stringify({
      engine: 'codex-app-server', privacy: 'cloud-assisted', taskId: 'task-exact-target'
    }) });
    assert.equal(missingWorkspace.status, 400);
    assert.deepEqual(await missingWorkspace.json(), { error: 'CODEX_WORKSPACE_REQUIRED' });
    assert.equal(store.listTasks(project.id).length, 0, 'Rejected engine selection must not claim or create a task.');
  } finally { store.close(); }
});

test('Codex Engineering stays unavailable without a verified isolated client profile and does not claim work', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-codex-api-profile-gate-'));
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Codex unavailable gate');
    const task = store.createTask(project.id, 'Review the selected workspace');
    const registry = new ModelRegistry([]);
    const harness = new Harness(store, registry, directory);
    const app = createApi(store, token, registry, undefined, harness);
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const status = await app.request('/v1/system/codex-engine/status', { headers: { authorization: `Bearer ${token}` } });
    assert.equal(status.status, 200);
    assert.deepEqual(await status.json(), { available: false, reason: 'CODEX_MCP_ISOLATION_UNVERIFIED' });

    const response = await app.request(`/v1/projects/${project.id}/tasks/run-next`, { method: 'POST', headers, body: JSON.stringify({
      engine: 'codex-app-server', privacy: 'cloud-assisted', taskId: task.id, workspaceRoot: directory
    }) });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'CODEX_MCP_ISOLATION_UNVERIFIED' });
    assert.equal(store.getTask(project.id, task.id)?.state, 'queued', 'unavailable Codex must not claim or mutate a task');
    assert.deepEqual(store.listCodexRuns(project.id, task.id), []);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('published task run contract advertises an optional bounded engine selector', () => {
  const contract = generateGatewayOpenApi();
  const route = contract.paths['/v1/projects/{projectId}/tasks/run-next'];
  assert.ok(route);
  const schema = route.post.requestBody.content['application/json'].schema;
  assert.equal(Value.Check(schema, { engine: 'native', privacy: 'local-only' }), true);
  assert.equal(Value.Check(schema, { engine: 'codex-app-server', privacy: 'cloud-assisted', taskId: 'task-a' }), true);
  assert.equal(Value.Check(schema, { engine: 'unknown', privacy: 'local-only' }), false);
});
