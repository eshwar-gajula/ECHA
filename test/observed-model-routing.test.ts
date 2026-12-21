import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { ObservedModelRouting } from '../src/observed-model-routing.js';
import { ModelRegistry, type ProviderConfig } from '../src/models.js';

test('observed routing ranks only sufficiently sampled peers, with failures, expiry and workload isolation', () => {
  let now = 0;
  const router = new ObservedModelRouting(() => now);
  const a = { providerId: 'a', modelId: 'm' }, b = { providerId: 'b', modelId: 'm' }, cold = { providerId: 'cold', modelId: 'm' };
  const record = (route: typeof a, workload: string, duration: number, outcome: 'success' | 'failure' | 'ignored') => {
    const finish = router.start(route, workload); now += duration; finish(outcome); finish('failure');
  };
  for (let i = 0; i < 3; i++) { record(a, 'chat', 100, 'failure'); record(b, 'chat', 500, 'success'); }
  record(cold, 'chat', 1, 'ignored');
  assert.deepEqual(router.rank([a, cold, b], 'chat', x => x), [b, cold, a]);
  assert.deepEqual(router.rank([a, b], 'tools', x => x), [a, b]);
  now += 15 * 60_000 + 1;
  assert.deepEqual(router.rank([a, b], 'chat', x => x), [a, b]);
});

test('first-byte timing is retained only when the stream reaches a classified outcome', () => {
  let now = 0;
  const router = new ObservedModelRouting(() => now), route = { providerId: 'local', modelId: 'test' };
  const failed = router.start(route, '["stream",["chat"],null]');
  now = 12; failed('first-byte'); now = 500; failed('first-byte');
  assert.deepEqual(router.summaries(new Set(['local'])), [], 'an unfinished stream is not a success');
  failed('failure');
  const sample = router.summaries(new Set(['local']))[0]!;
  assert.equal(sample.elapsedMs, 12); assert.equal(sample.failureRate, 1);
  const cancelled = router.start(route, '["stream",["chat"],null]');
  now = 510; cancelled('first-byte'); cancelled('ignored');
  assert.equal(router.summaries(new Set(['local']))[0]?.count, 1);
});

test('a stream failing after its first bytes is not recorded as a healthy route', async () => {
  const provider: ProviderConfig = { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11441/v1' };
  const registry = new ModelRegistry([provider], (async (input: string | URL | Request) => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'test', capabilities: ['chat'] }] });
    let sent = false;
    return new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sent) { sent = true; controller.enqueue(new TextEncoder().encode('data: partial\\n\\n')); }
        else controller.error(new Error('fixture transport failed'));
      }
    }), { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch);
  try {
    const stream = await registry.streamChat('local-only', [{ role: 'user', content: 'fixture' }]);
    await assert.rejects(stream.text());
    const sample = registry.routingObservations('local-only')[0]!;
    assert.equal(sample.count, 1); assert.equal(sample.failureRate, 1);
  } finally { registry.dispose(); }
});

test('stream cancellation remains unobserved until provider cleanup settles', async () => {
  const provider: ProviderConfig = { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11441/v1' };
  let cancelled = false, finishCancellation!: () => void;
  const registry = new ModelRegistry([provider], (async (input: string | URL | Request) => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'test', capabilities: ['chat'] }] });
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode('data: partial\n\n')); },
      cancel() { cancelled = true; return new Promise<void>(resolve => { finishCancellation = resolve; }); }
    }), { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch);
  try {
    const response = await registry.streamChat('local-only', [{ role: 'user', content: 'fixture' }]);
    const reader = response.body!.getReader();
    await reader.read();
    const cancellation = reader.cancel();
    await delay(10);
    assert.equal(cancelled, true);
    assert.deepEqual(registry.routingObservations('local-only'), []);
    finishCancellation();
    await cancellation;
  } finally { registry.dispose(); }
});

test('automatic routing uses observed inference latency while explicit and privacy selections stay pinned', async () => {
  const providers: ProviderConfig[] = [
    { id: 'slow', kind: 'local', baseUrl: 'http://127.0.0.1:11441/v1' },
    { id: 'fast', kind: 'local', baseUrl: 'http://127.0.0.1:11442/v1' },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://gateway.example/v1', apiKey: randomBytes(32).toString('hex') }
  ];
  const attempts: string[] = [];
  const registry = new ModelRegistry(providers, (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const provider = providers.find(p => new URL(p.baseUrl).origin === url.origin)!;
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: provider.id + '-model', capabilities: ['chat', 'tools'] }] });
    attempts.push(provider.id);
    if (provider.id === 'slow') await delay(50);
    return Response.json({ choices: [{ message: { content: 'ok' } }] });
  }) as typeof fetch);
  const messages = [{ role: 'user', content: 'fixture' }];
  try {
    for (let i = 0; i < 3; i++) {
      await registry.chat('local-only', messages, 'slow-model', 'slow');
      await registry.chat('local-only', messages, 'fast-model', 'fast');
    }
    attempts.length = 0;
    await registry.chat('local-only', messages);
    assert.deepEqual(attempts, ['fast']);
    await registry.chat('local-only', messages, 'slow-model', 'slow');
    assert.deepEqual(attempts, ['fast', 'slow']);
    attempts.length = 0;
    await registry.chatWithTools('local-only', messages, [{ type: 'function', function: { name: 'test', parameters: { type: 'object' } } }]);
    assert.deepEqual(attempts, ['slow'], 'chat observations do not change tool routing');
  } finally { registry.dispose(); }
});

test('a configured specialist preference outranks observed speed', async () => {
  const providers: ProviderConfig[] = [
    { id: 'slow', kind: 'local', baseUrl: 'http://127.0.0.1:11441/v1' },
    { id: 'fast', kind: 'local', baseUrl: 'http://127.0.0.1:11442/v1' }
  ];
  const attempts: string[] = [];
  const registry = new ModelRegistry(providers, (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const id = url.port === '11441' ? 'slow' : 'fast';
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id, capabilities: ['tools', 'chat'] }] });
    attempts.push(id); if (id === 'slow') await delay(30);
    return Response.json({ choices: [{ message: { content: 'ok' } }] });
  }) as typeof fetch, { specialistModelRoutes: { research: { providerId: 'slow' } } });
  const messages = [{ role: 'user', content: 'fixture' }], tools = [{ type: 'function' as const, function: { name: 'test', parameters: { type: 'object' } } }];
  try {
    for (let i = 0; i < 3; i++) for (const id of ['slow', 'fast'])
      await registry.chatWithTools('local-only', messages, tools, id, id);
    attempts.length = 0;
    await registry.chatWithTools('local-only', messages, tools, undefined, undefined, undefined, undefined, 'research');
    assert.deepEqual(attempts, ['slow']);
  } finally { registry.dispose(); }
});

test('stream first-byte observations are separate from completion and drive subsequent stream selection', async () => {
  const providers: ProviderConfig[] = [
    { id: 'slow', kind: 'local', baseUrl: 'http://127.0.0.1:11441/v1' },
    { id: 'fast', kind: 'local', baseUrl: 'http://127.0.0.1:11442/v1' }
  ];
  const attempts: string[] = [];
  const registry = new ModelRegistry(providers, (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const id = url.port === '11441' ? 'slow' : 'fast';
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id, capabilities: ['chat'] }] });
    attempts.push(id);
    if (id === 'slow') await delay(40);
    return JSON.parse(String(init?.body)).stream
      ? new Response('data: answer\n\n', { headers: { 'content-type': 'text/event-stream' } })
      : Response.json({ choices: [{ message: { content: 'ok' } }] });
  }) as typeof fetch);
  const messages = [{ role: 'user', content: 'fixture' }];
  try {
    for (let i = 0; i < 3; i++) for (const id of ['slow', 'fast']) {
      const stream = await registry.streamChat('local-only', messages, id, undefined, id);
      await stream.text();
    }
    attempts.length = 0;
    await (await registry.streamChat('local-only', messages)).text();
    assert.deepEqual(attempts, ['fast']);
    attempts.length = 0;
    await registry.chat('local-only', messages);
    assert.deepEqual(attempts, ['slow'], 'stream timing does not affect non-streaming chat');
  } finally { registry.dispose(); }
});
