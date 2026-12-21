import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { pluginCatalogResponseSchema, pluginConfigurationResponseSchema, pluginInstallResponseSchema, pluginListResponseSchema,
  pluginSkillResponseSchema, pluginStatusResponseSchema, pluginUninstallResponseSchema } from '../src/plugin-api-contracts.js';
import { pluginInstallSchema, pluginConfigurationInputSchema, pluginPermissionGrantSchema, pluginToolCallSchema } from '../src/plugins.js';
import { Store } from '../src/storage.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';

test('plugin lifecycle contracts match authenticated project-scoped responses and permission gates', async () => {
  const paths = generateGatewayOpenApi().paths;
  const root = '/v1/projects/{projectId}/plugins';
  const schema = (operation: unknown, status: string) => (operation as { responses: Record<string, { content: { 'application/json': { schema: unknown } } }> })
    .responses[status]!.content['application/json'].schema;
  const body = (operation: unknown) => (operation as { requestBody: { content: { 'application/json': { schema: unknown } } } })
    .requestBody.content['application/json'].schema;
  assert.deepEqual(schema(paths['/v1/plugins/catalog']!.get, '200'), pluginCatalogResponseSchema);
  assert.deepEqual(schema(paths[root]!.get, '200'), pluginListResponseSchema);
  assert.deepEqual(body(paths[root + '/install']!.post), pluginInstallSchema);
  assert.deepEqual(body(paths[root + '/{pluginId}/configuration']!.put), pluginConfigurationInputSchema);
  assert.deepEqual(body(paths[root + '/{pluginId}/{action}']!.post), pluginPermissionGrantSchema);
  assert.deepEqual(body(paths[root + '/{pluginId}/mcp-tools/{toolName}']!.post), pluginToolCallSchema);

  const store = new Store(':memory:'), token = 'plugin-contract-token-000000000000000';
  const app = createApi(store, token), headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const request = (path: string, method = 'GET', data?: unknown) => app.request(path, { method, headers,
    ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    const base = `/v1/projects/${a.id}/plugins`;
    assert.equal((await app.request('/v1/plugins/catalog')).status, 401);
    const catalog = await request('/v1/plugins/catalog');
    const catalogBody = await catalog.json() as { plugins: Array<{ id: string }> };
    assert.ok(Value.Check(pluginCatalogResponseSchema, catalogBody));
    const id = catalogBody.plugins[0]!.id;
    const installed = await request(base + '/install', 'POST', { pluginId: id, version: '1.0.0' });
    assert.equal(installed.status, 201);
    assert.ok(Value.Check(pluginInstallResponseSchema, await installed.json()));
    const list = await request(base);
    assert.ok(Value.Check(pluginListResponseSchema, await list.json()));
    const other = await (await request(`/v1/projects/${b.id}/plugins`)).json();
    assert.deepEqual(other, { plugins: [] });
    assert.equal((await request(`/v1/projects/${b.id}/plugins/${id}/configuration`)).status, 404);
    const config = await request(`${base}/${id}/configuration`);
    assert.ok(Value.Check(pluginConfigurationResponseSchema, await config.json()));
    const changed = await request(`${base}/${id}/configuration`, 'PUT', { configuration: { maxSources: 4 } });
    assert.equal(changed.status, 200);
    assert.ok(Value.Check(pluginConfigurationResponseSchema, await changed.json()));
    const skill = `${base}/${id}/skills/research-brief`;
    assert.equal((await request(skill)).status, 403);
    const enabled = await request(`${base}/${id}/enable`, 'POST', { permissions: ['mcp.read', 'skills.read'] });
    assert.equal(enabled.status, 200);
    assert.ok(Value.Check(pluginStatusResponseSchema, await enabled.json()));
    const read = await request(skill);
    assert.equal(read.status, 200);
    assert.ok(Value.Check(pluginSkillResponseSchema, await read.json()));
    const blockedTool = await request(`${base}/${id}/mcp-tools/undeclared`, 'POST', { args: {} });
    assert.equal(blockedTool.status, 403);
    const updated = await request(`${base}/${id}/update`, 'POST', { version: '1.1.0' });
    assert.equal(updated.status, 200);
    assert.ok(Value.Check(pluginInstallResponseSchema, await updated.json()));
    const revoked = await request(`${base}/${id}/revoke`, 'POST');
    assert.equal(revoked.status, 200);
    assert.ok(Value.Check(pluginStatusResponseSchema, await revoked.json()));
    assert.equal((await request(`${base}/${id}/enable`, 'POST', { permissions: ['mcp.read', 'skills.read'] })).status, 409);
    const removed = await request(`${base}/${id}/uninstall`, 'POST');
    assert.ok(Value.Check(pluginUninstallResponseSchema, await removed.json()));
    assert.equal((await request(skill)).status, 404);
  } finally { app.dispose(); store.close(); }
});
