import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { ModelRegistry } from '../src/models.js';

const provider = { id: 'gateway', kind: 'cloud-gateway' as const, baseUrl: 'https://gateway.example/v1', apiKey: randomBytes(32).toString('hex') };
const messages = [{ role: 'user', content: 'Hello' }];

test('catalog deadline and cancellation bound a transport that ignores abort', async () => {
  const pending: Array<(response: Response) => void> = [];
  let cancelled = 0;
  const fetcher = (async () => new Promise<Response>(resolve => pending.push(resolve))) as typeof fetch;
  const registry = new ModelRegistry([provider], fetcher, { probeTimeoutMs: 100 });
  // AbortSignal.timeout uses an unref'ed timer in Node.
  const keepAlive = setTimeout(() => {}, 5000);
  try {
    assert.equal((await registry.probe(provider)).status, 'unavailable');
    const controller = new AbortController();
    const request = registry.probe(provider, controller.signal);
    controller.abort(new Error('caller-stopped'));
    await assert.rejects(request, /caller-stopped/u);
    for (const resolve of pending) resolve(new Response(new ReadableStream({ cancel() { cancelled++; } })));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cancelled, pending.length, 'Late provider responses are discarded.');
  } finally { clearTimeout(keepAlive); registry.dispose(); }
});

test('a stalled inference transport releases its route and fails over without leaking local-only data', async () => {
  const providers = [
    { id: 'first', kind: 'local' as const, baseUrl: 'http://127.0.0.1:12001/v1' },
    { id: 'second', kind: 'local' as const, baseUrl: 'http://127.0.0.1:12002/v1' },
    provider
  ];
  const calls: string[] = [];
  const fetcher = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/models')) {
      assert.notEqual(url.hostname, 'gateway.example');
      return Response.json({ data: [{ id: 'fixture-model', capabilities: ['chat'] }] });
    }
    calls.push(url.port);
    if (url.port === '12001') return new Promise<Response>(() => {});
    if (url.port !== '12002') throw new Error('cloud must not be contacted');
    return Response.json({ choices: [{ message: { content: 'fallback' } }] });
  }) as typeof fetch;
  const registry = new ModelRegistry(providers, fetcher, { requestTimeoutMs: 100, retryDelayMs: 0 });
  const keepAlive = setTimeout(() => {}, 5000);
  try {
    const result = await registry.chat('local-only', messages);
    assert.match(JSON.stringify(result), /fallback/u);
    assert.deepEqual(calls, ['12001', '12002']);
  } finally { clearTimeout(keepAlive); registry.dispose(); }
});
