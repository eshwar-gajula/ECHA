import assert from 'node:assert/strict';
import test from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';
import { projectExecutionSettingsUpdateSchema } from '../src/project-execution-settings.js';

test('project execution settings OpenAPI matches authenticated revisioned GET and PUT', async () => {
  const store = new Store(':memory:');
  const token = 'execution-settings-contract-token-000000';
  const app = createApi(store, token);
  try {
    const project = store.createProject('Execution settings contract');
    const path = `/v1/projects/${project.id}/execution-settings`;
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const contract = generateGatewayOpenApi().paths['/v1/projects/{projectId}/execution-settings'];
    assert.equal(contract.get.operationId, 'getProjectExecutionSettings');
    assert.equal(contract.put.operationId, 'setProjectExecutionSettings');
    assert.equal((await app.request(path)).status, 401);
    const initial = await (await app.request(path, { headers })).json();
    assert.deepEqual(initial, { maxSteps: 12, revision: 0, updatedAt: null });
    assert.equal((await app.request(path, { method: 'PUT', headers, body: JSON.stringify({ maxSteps: 13, revision: 0 }) })).status, 400);
    const input = { maxSteps: 6, revision: 0 };
    assert.equal(Value.Check(projectExecutionSettingsUpdateSchema, input), true);
    const saved = await app.request(path, { method: 'PUT', headers, body: JSON.stringify(input) });
    assert.equal(saved.status, 200);
    const result = await saved.json() as { maxSteps: number; revision: number; updatedAt: string };
    assert.equal(result.maxSteps, 6); assert.equal(result.revision, 1); assert.ok(result.updatedAt);
    assert.equal((await app.request(path, { method: 'PUT', headers, body: JSON.stringify(input) })).status, 409);
    assert.equal((await (await app.request(path, { headers })).json()).maxSteps, 6);
  } finally { app.dispose(); store.close(); }
});
