import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';

test('every concrete gateway route is published with its HTTP method', async () => {
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex');
  const app = createApi(store, token);
  try {
    const spec = generateGatewayOpenApi();
    const paths = spec.paths as Record<string, Record<string, unknown>>;
    const concrete = app.routes.filter(route => ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(route.method) && !route.path.includes('*'));
    const missing = concrete.filter(route => !paths[route.path.replace(/:([A-Za-z0-9_]+)/gu, '{$1}')]?.[route.method.toLowerCase()]);
    assert.ok(concrete.length > 100, 'The route inventory must include the mounted gateway routes.');
    assert.deepEqual(missing.map(route => `${route.method} ${route.path}`), []);
    const health = await app.request('/health');
    assert.equal(health.status, 200);
    assert.ok(Value.Check(spec.paths['/health'].get.responses[200].content['application/json'].schema, await health.json()));
    const openapi = await app.request('/v1/openapi.json', { headers: { authorization: `Bearer ${token}` } });
    assert.equal(openapi.status, 200);
    assert.ok(Value.Check(spec.paths['/v1/openapi.json'].get.responses[200].content['application/json'].schema, await openapi.json()));
    assert.equal((await app.request('/v1/openapi.json')).status, 401);
  } finally { app.dispose(); store.close(); }
});

test('MCP watch and task diagnostic contracts publish their response formats', () => {
  const paths = generateGatewayOpenApi().paths;
  const watch = paths['/v1/projects/{projectId}/mcp/subscriptions'].post;
  const input = watch.requestBody.content['application/json'].schema;
  const output = watch.responses[201].content['application/json'].schema;
  assert.equal(Value.Check(input, { uri: 'memory://project/item' }), true);
  assert.equal(Value.Check(input, { uri: '', extra: true }), false);
  assert.equal(Value.Check(output, { id: '00000000-0000-0000-0000-000000000000', expiresInSeconds: 30 }), true);
  assert.equal(Value.Check(output, { id: 'invalid', expiresInSeconds: 301 }), false);
  const events = paths['/v1/projects/{projectId}/mcp/subscriptions/{id}/events'].get;
  assert.ok(events.responses[200].content['text/event-stream']);
  assert.equal(paths['/v1/projects/{projectId}/mcp/subscriptions/{id}'].delete.responses[204].description, 'Resource watch stopped');
  assert.ok(paths['/v1/projects/{projectId}/tasks/{taskId}/diagnostics'].get.responses[200].content['application/json'].schema);
});
