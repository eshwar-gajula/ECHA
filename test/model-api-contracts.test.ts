import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { modelCatalogResponseSchema, visionCatalogResponseSchema } from '../src/model-api-contracts.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';

test('model discovery contracts document privacy, authentication and actual catalog shapes', async () => {
  const calls: string[] = [];
  const registry = new ModelRegistry([
    { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://gateway.example/v1', apiKey: 'fixture-only' }
  ], (async (input: string | URL | Request) => {
    const url = String(input); calls.push(url);
    if (url.endsWith('/api/show')) return Response.json({ capabilities: ['completion', 'vision'] });
    if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: 'vision-fixture' }] });
    return Response.json({ data: [{ id: 'vision-fixture', capabilities: ['chat', 'vision'] }] });
  }) as typeof fetch);
  const store = new Store(':memory:');
  const token = 'model-api-contract-fixture-token-000000000000';
  const app = createApi(store, token, registry);
  const headers = { authorization: `Bearer ${token}` };
  try {
    assert.equal((await app.request('/v1/models')).status, 401);
    assert.equal((await app.request('/v1/vision/models')).status, 401);
    const local = await app.request('/v1/models', { headers });
    assert.equal(local.status, 200); assert.equal(local.headers.get('cache-control'), 'no-store');
    const catalog = await local.json(); assert.ok(Value.Check(modelCatalogResponseSchema, catalog));
    assert.ok(!calls.some(url => url.includes('gateway.example')));
    const cloud = await app.request('/v1/models?privacy=cloud-assisted&refresh=true', { headers });
    assert.equal(cloud.status, 200); assert.ok(Value.Check(modelCatalogResponseSchema, await cloud.json()));
    assert.ok(calls.some(url => url.includes('gateway.example')));
    const vision = await app.request('/v1/vision/models', { headers });
    assert.equal(vision.status, 200);
    const visionCatalog = await vision.json();
    assert.ok(Value.Check(visionCatalogResponseSchema, visionCatalog));
    assert.equal((visionCatalog as { models: unknown[] }).models.length, 1);
    assert.equal((await app.request('/v1/models?refresh=invalid', { headers })).status, 400);
    assert.equal((await app.request('/v1/models?privacy=invalid', { headers })).status, 400);
    assert.ok(generateGatewayOpenApi().paths['/v1/models'].get);
    assert.ok(generateGatewayOpenApi().paths['/v1/vision/models'].get);
  } finally { app.dispose(); store.close(); }
});

test('vision discovery reports an unconfigured registry', async () => {
  const store = new Store(':memory:');
  const token = 'model-api-empty-fixture-token-000000000000000';
  const app = createApi(store, token);
  try {
    const response = await app.request('/v1/vision/models', { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'MODELS_NOT_CONFIGURED' });
  } finally { app.dispose(); store.close(); }
});
