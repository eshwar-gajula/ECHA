import assert from 'node:assert/strict';
import test from 'node:test';
import { ModelRegistry } from '../src/models.js';

const provider = { id: 'gateway', kind: 'cloud-gateway' as const, baseUrl: 'https://gateway.example/v1', apiKey: 'fixture-key' };
const messages = [{ role: 'user', content: 'Hello' }];

test('a second short catalog rate limit suppresses forced probes until its window expires', async t => {
  let now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  let calls = 0;
  const registry = new ModelRegistry([provider], (async () => {
    calls++;
    if (calls <= 2) return new Response(null, { status: 429, headers: { 'retry-after': calls === 1 ? '0' : '1' } });
    return Response.json({ data: [{ id: 'auto' }] });
  }) as typeof fetch, { retryDelayMs: 0 });
  try {
    assert.equal((await registry.discover(true))[0]?.status, 'unavailable');
    assert.equal((await registry.discover(true))[0]?.status, 'unavailable');
    assert.equal(calls, 2);
    now += 1000;
    assert.equal((await registry.discover(true))[0]?.status, 'available');
    assert.equal(calls, 3);
  } finally { registry.dispose(); }
});

test('a second short inference rate limit suppresses requests until expiry', async t => {
  let now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  let calls = 0;
  const registry = new ModelRegistry([provider], (async (input: string | URL | Request) => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'auto' }] });
    calls++;
    if (calls <= 2) return new Response(null, { status: 429, headers: { 'retry-after': calls === 1 ? '0' : '1' } });
    return Response.json({ choices: [{ message: { content: 'ok' } }] });
  }) as typeof fetch, { retryDelayMs: 0 });
  try {
    await assert.rejects(registry.chat('cloud-assisted', messages), /PROVIDER_HTTP_429/u);
    await assert.rejects(registry.chat('cloud-assisted', messages), /PROVIDER_HTTP_429/u);
    assert.equal(calls, 2);
    now += 1000;
    await registry.chat('cloud-assisted', messages);
    assert.equal(calls, 3);
  } finally { registry.dispose(); }
});
