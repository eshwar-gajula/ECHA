import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { modelRoutingResponseSchema } from '../src/model-api-contracts.js';
import { ModelRegistry, type ProviderConfig } from '../src/models.js';
import { Store } from '../src/storage.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';

test('routing observations are authenticated, contract checked and scoped to eligible providers without inference', async () => {
  const credential = randomBytes(32).toString('hex'), token = randomBytes(32).toString('hex');
  const providers: ProviderConfig[] = [
    { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11441/v1' },
    { id: 'remote-mislabeled', kind: 'local', baseUrl: 'https://remote.example/v1' },
    { id: 'loopback-cloud', kind: 'cloud-gateway', baseUrl: 'http://127.0.0.1:11442/v1', apiKey: credential }
  ];
  let calls = 0;
  const registry = new ModelRegistry(providers, (async (input: string | URL | Request) => {
    calls++;
    const url = new URL(input instanceof Request ? input.url : String(input));
    const provider = providers.find(item => new URL(item.baseUrl).origin === url.origin)!;
    return url.pathname.endsWith('/models')
      ? Response.json({ data: [{ id: `${provider.id}-model`, capabilities: ['chat'] }] })
      : Response.json({ choices: [{ message: { content: 'Private response' } }] });
  }) as typeof fetch);
  const store = new Store(':memory:'), app = createApi(store, token, registry);
  const headers = { authorization: `Bearer ${token}` }, endpoint = '/v1/models/routing-observations';
  const prompt = 'Private synthetic input';
  try {
    for (const id of providers.map(item => item.id)) {
      await registry.chat('cloud-assisted', [{ role: 'user', content: prompt }], `${id}-model`, id);
    }
    const before = calls;
    assert.equal((await app.request(endpoint)).status, 401);
    assert.equal((await app.request(`${endpoint}?privacy=unknown`, { headers })).status, 400);
    async function read(suffix: string) {
      const response = await app.request(endpoint + suffix, { headers });
      assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
      const body: unknown = await response.json(); assert.ok(Value.Check(modelRoutingResponseSchema, body));
      const serialized = JSON.stringify(body);
      for (const privateText of [credential, token, prompt, 'Private response', 'remote.example']) assert.ok(!serialized.includes(privateText));
      return (body as { observations: Array<{ providerId: string; count: number }> }).observations;
    }
    assert.deepEqual((await read('')).map(item => item.providerId), ['local']);
    assert.deepEqual((await read('?privacy=local-only')).map(item => item.providerId), ['local']);
    assert.deepEqual(new Set((await read('?privacy=cloud-assisted')).map(item => item.providerId)),
      new Set(providers.map(item => item.id)));
    assert.equal(calls, before, 'observation reads must not contact any provider');
    assert.ok(generateGatewayOpenApi().paths[endpoint]?.get);
    assert.equal(Value.Check(modelRoutingResponseSchema, { observations: [], prompt }), false);
  } finally { await app.dispose(); registry.dispose(); store.close(); }
});
