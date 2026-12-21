import assert from 'node:assert/strict';
import test from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { mcpArgumentsSchema, mcpToolListSchema, mcpToolResultSchema } from '../src/mcp-api-contracts.js';
import { Store } from '../src/storage.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';

test('MCP API contracts document actual routes, argument objects and result shapes', async () => {
  const paths = generateGatewayOpenApi().paths;
  const list = paths['/v1/projects/{projectId}/mcp/tools']!.get!;
  const call = paths['/v1/projects/{projectId}/mcp/tools/{name}/call']!.post!;
  const schema = (operation: unknown) => (operation as { responses: Record<string, { content: { 'application/json': { schema: unknown } } }> }).responses['200']!.content['application/json'].schema;
  assert.deepEqual(schema(list), mcpToolListSchema); assert.deepEqual(schema(call), mcpToolResultSchema);
  assert.deepEqual((call.requestBody as { content: { 'application/json': { schema: unknown } } }).content['application/json'].schema, mcpArgumentsSchema);
  for (const input of [null, [], 'text', 1, true]) assert.equal(Value.Check(mcpArgumentsSchema, input), false);
  assert.equal(Value.Check(mcpArgumentsSchema, { nested: { value: 'text' } }), true);
  const store = new Store(':memory:'), token = 'mcp-contract-test-token-000000000000';
  const app = createApi(store, token), headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const project = store.createProject('MCP');
    assert.equal((await app.request(`/v1/projects/${project.id}/mcp/tools`)).status, 401);
    assert.equal((await app.request('/v1/projects/missing/mcp/tools', { headers })).status, 404);
    assert.equal((await app.request('/v1/projects/missing/mcp/tools/echo/call', { method: 'POST', headers, body: '{}' })).status, 404);
  } finally { app.dispose(); store.close(); }
});
