import assert from 'node:assert/strict';
import test from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { memorySettingsSchema, memorySettingsResponseSchema, memoryPipelineResponseSchema } from '../src/api-schemas.js';
import { Store } from '../src/storage.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';

test('memory settings and pipeline OpenAPI use shared runtime schemas and scoped authenticated routes', async () => {
  const paths = generateGatewayOpenApi().paths;
  const settings = paths['/v1/projects/{projectId}/memories/settings']!;
  const pipeline = paths['/v1/projects/{projectId}/memories/pipeline']!;
  const request = settings.put!.requestBody as { content: { 'application/json': { schema: unknown } } };
  assert.deepEqual(request.content['application/json'].schema, memorySettingsSchema);
  const schema = (operation: unknown) => (operation as { responses: Record<string, { content: { 'application/json': { schema: unknown } } }> }).responses['200']!.content['application/json'].schema;
  assert.deepEqual(schema(settings.get), memorySettingsResponseSchema);
  assert.deepEqual(schema(settings.put), memorySettingsResponseSchema);
  assert.deepEqual(schema(pipeline.get), memoryPipelineResponseSchema);
  const store = new Store(':memory:'), token = 'memory-contract-token-000000000000';
  const app = createApi(store, token), headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    const base = `/v1/projects/${a.id}/memories`;
    assert.equal((await app.request(`${base}/settings`)).status, 401);
    assert.equal((await app.request(`${base}/pipeline`)).status, 401);
    const result = await app.request(`${base}/settings`, { method: 'PUT', headers, body: JSON.stringify({ autoCaptureEnabled: true, retentionDays: 90 }) });
    assert.equal(result.status, 200); assert.equal(Value.Check(memorySettingsResponseSchema, await result.json()), true);
    const other = await (await app.request(`/v1/projects/${b.id}/memories/settings`, { headers })).json() as { settings: { autoCaptureEnabled: boolean } };
    assert.equal(other.settings.autoCaptureEnabled, false);
    const status = await app.request(`${base}/pipeline`, { headers });
    assert.equal(status.status, 200); assert.equal(Value.Check(memoryPipelineResponseSchema, await status.json()), true);
    assert.equal((await app.request(`${base}/settings`, { method: 'PUT', headers, body: '{"autoCaptureEnabled":true,"retentionDays":45}' })).status, 400);
    assert.equal((await app.request('/v1/projects/missing/memories/pipeline', { headers })).status, 404);
  } finally { app.dispose(); store.close(); }
});
