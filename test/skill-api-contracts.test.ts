import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { skillCatalogRequestSchema, skillCatalogResponseSchema, skillCreateSchema, skillSaveSchema, skillWorkspaceResponseSchema } from '../src/skill-api-contracts.js';
import { Store } from '../src/storage.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';

test('skill OpenAPI publishes shared runtime request schemas and all authoring methods', () => {
  const paths = generateGatewayOpenApi().paths;
  const catalog = paths['/v1/projects/{projectId}/skills/catalog']!;
  const source = paths['/v1/projects/{projectId}/skills/{name}/source']!;
  const workspace = paths['/v1/projects/{projectId}/skills/authoring-workspace']!;
  const body = (operation: unknown) => (operation as { requestBody: { content: { 'application/json': { schema: unknown } } } }).requestBody.content['application/json'].schema;
  assert.deepEqual(body(catalog.post), skillCatalogRequestSchema);
  assert.deepEqual(body(source.post), skillCreateSchema);
  assert.deepEqual(body(source.put), skillSaveSchema);
  assert.ok(source.get && workspace.get);
});

test('authenticated skill catalog and workspace responses match published schemas', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-skill-contract-'));
  const store = new Store(':memory:');
  const harness = new Harness(store, new ModelRegistry([]), root, undefined, undefined,
    process.platform === 'win32' ? loadNativeWorkspaceAddon() : undefined);
  const token = 'skill-contract-test-token-000000000000';
  const app = createApi(store, token, undefined, undefined, harness);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const project = store.createProject('Bound'), other = store.createProject('Other');
    store.syncKnowledgeDocuments(project.id, root, [], null);
    const url = `/v1/projects/${project.id}/skills`;
    assert.equal((await app.request(`${url}/authoring-workspace`)).status, 401);
    const catalog = await app.request(`${url}/catalog`, { method: 'POST', headers, body: '{}' });
    assert.equal(catalog.status, 200); assert.equal(Value.Check(skillCatalogResponseSchema, await catalog.json()), true);
    const workspace = await app.request(`${url}/authoring-workspace`, { headers });
    assert.equal(workspace.status, 200); assert.equal(Value.Check(skillWorkspaceResponseSchema, await workspace.json()), true);
    assert.equal((await app.request(`/v1/projects/${other.id}/skills/authoring-workspace`, { headers })).status, 409);
    assert.equal((await app.request(`${url}/catalog`, { method: 'POST', headers, body: '{"extra":true}' })).status, 400);
    assert.equal((await app.request(`${url}/review/source`, { method: 'PUT', headers, body: '{"content":"bad"}' })).status, 400);
  } finally { app.dispose(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
