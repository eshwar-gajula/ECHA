import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelRegistry } from '../src/models.js';

const providers = [
  { id: 'primary', kind: 'cloud-gateway' as const, baseUrl: 'https://primary.example/v1', apiKey: 'fixture-primary' },
  { id: 'secondary', kind: 'cloud-gateway' as const, baseUrl: 'https://secondary.example/v1', apiKey: 'fixture-secondary' }
];
const messages = [{ role: 'user', content: 'hello' }];

test('long provider retry hints suppress repeated inference while allowing authorized fallback', async t => {
  let now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const calls: string[] = [];
  const registry = new ModelRegistry(providers, (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: 'auto' }] });
    calls.push(url.hostname);
    if (url.hostname === 'primary.example' && now < 1_800_000_005_000) {
      return new Response(null, { status: 429, headers: { 'retry-after': '5' } });
    }
    return Response.json({ choices: [{ message: { content: 'ok' } }] });
  }) as typeof fetch, { retryDelayMs: 0 });
  try {
    await registry.chat('cloud-assisted', messages);
    await registry.chat('cloud-assisted', messages);
    assert.deepEqual(calls, ['primary.example', 'secondary.example', 'secondary.example']);
    now += 5000;
    await registry.chat('cloud-assisted', messages);
    assert.equal(calls.at(-1), 'primary.example');
  } finally { registry.dispose(); }
});

test('catalog retry dates suppress forced probes until the server window expires', async t => {
  let now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  let calls = 0;
  const registry = new ModelRegistry([providers[0]!], (async () => {
    calls++;
    if (calls === 1) return new Response(null, { status: 429, headers: { 'retry-after': new Date(now + 10_000).toUTCString() } });
    return Response.json({ data: [{ id: 'auto' }] });
  }) as typeof fetch, { retryDelayMs: 0 });
  try {
    assert.equal((await registry.discover(true))[0]?.status, 'unavailable');
    assert.equal((await registry.discover(true))[0]?.status, 'unavailable');
    assert.equal(calls, 1);
    now += 10_000;
    assert.equal((await registry.discover(true))[0]?.status, 'available');
    assert.equal(calls, 2);
  } finally { registry.dispose(); }
});

test('zero retry hint permits the existing single immediate retry', async () => {
  let calls = 0;
  const registry = new ModelRegistry([providers[0]!], (async (input: string | URL | Request) => {
    if (new URL(String(input)).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'auto' }] });
    if (++calls === 1) return new Response(null, { status: 429, headers: { 'retry-after': '0' } });
    return Response.json({ choices: [{ message: { content: 'ok' } }] });
  }) as typeof fetch, { retryDelayMs: 0 });
  try {
    await registry.chat('cloud-assisted', messages);
    assert.equal(calls, 2);
  } finally { registry.dispose(); }
});
