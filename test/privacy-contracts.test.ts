import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { diagnosticSnapshotSchema, projectExportSchema, projectMemorySchema, projectPrivacyPolicySchema } from '../src/privacy-contracts.js';
import { Store } from '../src/storage.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';

test('privacy OpenAPI contracts match authenticated runtime responses', async () => {
  const store = new Store(':memory:');
  const token = 'privacy-contract-test-token-000000000000000';
  const app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const project = store.createProject('Contract');
    const memory = store.createMemory(project.id, 'Synthetic memory', 'manual');
    const root = `/v1/projects/${project.id}`;
    for (const [path, schema] of [
      [`${root}/privacy`, projectPrivacyPolicySchema],
      [`${root}/memories/${memory.id}`, projectMemorySchema],
      [`${root}/export`, projectExportSchema],
      ['/v1/system/diagnostics', diagnosticSnapshotSchema]
    ] as const) {
      assert.equal((await app.request(path)).status, 401);
      const response = await app.request(path, { headers });
      assert.equal(response.status, 200);
      const payload: unknown = await response.json();
      assert.ok(Value.Check(schema, payload), `Response does not match ${path}`);
    }
    const spec = generateGatewayOpenApi();
    assert.ok(spec.paths['/v1/system/diagnostics'].put);
    assert.ok(spec.paths['/v1/projects/{projectId}/export'].get);
    assert.ok(spec.paths['/v1/projects/{projectId}/privacy'].put);
    assert.ok(spec.paths['/v1/projects/{projectId}/memories/{memoryId}'].put);
    const invalid = await app.request('/v1/system/diagnostics', { method: 'PUT', headers, body: '{"enabled":true,"extra":1}' });
    assert.equal(invalid.status, 400);
    const corrected = await app.request(`${root}/memories/${memory.id}`, {
      method: 'PUT', headers, body: JSON.stringify({ revision: memory.revision, content: 'Corrected synthetic memory' })
    });
    assert.equal(corrected.status, 200);
    assert.ok(Value.Check(projectMemorySchema, await corrected.json()));
  } finally { app.dispose(); store.close(); }
});
