import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelRegistry, providersFromEnvironment } from '../src/models.js';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';

test('model discovery stays local-only unless cloud-assisted privacy is explicitly requested', async () => {
  const calls: string[] = [];
  const token = 'model-discovery-local-only-fixture-token-at-least-32';
  const registry = new ModelRegistry([
    { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://gateway.example/v1', apiKey: 'test-only-key' }
  ], (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    return Response.json({ data: [{ id: url.includes('gateway.example') ? 'cloud-model' : 'local-model' }] });
  }) as typeof fetch);
  const store = new Store(':memory:');
  const app = createApi(store, token, registry);
  const headers = { authorization: `Bearer ${token}` };
  try {
    const local = await app.request('/v1/models', { headers });
    assert.equal(local.status, 200);
    assert.equal(local.headers.get('cache-control'), 'no-store');
    assert.deepEqual((await local.json() as { providers: Array<{ providerId: string }> }).providers.map(provider => provider.providerId), ['local']);
    assert.deepEqual(calls, ['http://127.0.0.1:11434/v1/models'], 'default discovery does not contact a gateway');

    const cloud = await app.request('/v1/models?privacy=cloud-assisted', { headers });
    assert.equal(cloud.status, 200);
    assert.deepEqual((await cloud.json() as { providers: Array<{ providerId: string }> }).providers.map(provider => provider.providerId), ['local', 'cloud']);
    assert.ok(calls.includes('https://gateway.example/v1/models'), 'cloud catalogs are queried only after explicit cloud-assisted selection');

    const invalid = await app.request('/v1/models?privacy=remote', { headers });
    assert.equal(invalid.status, 400);
    assert.deepEqual(await invalid.json(), { error: 'INVALID_PRIVACY' });
    const count = calls.length;
    const cached = await app.request('/v1/models?refresh=false', { headers });
    assert.equal(cached.status, 200); assert.equal(calls.length, count);
    const refresh = await app.request('/v1/models?refresh=true', { headers });
    assert.equal(refresh.status, 200);
    assert.deepEqual(calls.slice(count), ['http://127.0.0.1:11434/v1/models'], 'refresh stays local-only');
    const invalidRefresh = await app.request('/v1/models?refresh=yes', { headers });
    assert.equal(invalidRefresh.status, 400);
    assert.deepEqual(await invalidRefresh.json(), { error: 'INVALID_REFRESH' });
  } finally {
    app.dispose();
    store.close();
  }
});

test('local-only never calls cloud gateway even when cloud has models', async () => {
  const calls: string[] = [];
  const fakeFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('/models')) {
      return Response.json({ data: [{ id: url.includes('11434') ? 'local-model' : 'cloud-model' }] });
    }
    return Response.json({ choices: [{ message: { content: 'ok' } }] });
  }) as typeof fetch;
  const registry = new ModelRegistry([
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://example.com/v1', apiKey: 'configured-secret' },
    { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }
  ], fakeFetch);
  await registry.chat('local-only', [{ role: 'user', content: 'private' }]);
  assert.equal(calls.filter(url => url.includes('/chat/completions')).length, 1);
  assert.equal(calls.at(-1), 'http://127.0.0.1:11434/v1/chat/completions');
  await assert.rejects(registry.chat('local-only', [{ role: 'user', content: 'private' }], 'cloud-model'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/);
  assert.equal(calls.filter(url => url.includes('/chat/completions')).length, 1);
});

test('gateway without credentials is visibly unavailable and never contacted', async () => {
  let calls = 0;
  const registry = new ModelRegistry([{ id: 'cloud', kind: 'cloud-gateway', baseUrl: 'http://127.0.0.1:20128/v1' }],
    (async () => { calls++; return Response.json({ data: [] }); }) as typeof fetch);
  assert.deepEqual(await registry.discover(), [{ providerId: 'cloud', status: 'auth-required', models: [] }]);
  assert.equal(calls, 0);
  await assert.rejects(registry.chat('cloud-assisted', [{ role: 'user', content: 'Hi' }]), /NO_AVAILABLE_MODEL/);
});

test('local supervisor capability discovery honors explicit local model metadata without contacting gateways', async () => {
  const calls: string[] = [];
  const registry = new ModelRegistry(providersFromEnvironment({
    ECHA_OLLAMA_URL: 'http://127.0.0.1:11411/v1',
    ECHA_LOCAL_MODEL_CAPABILITIES: JSON.stringify({ 'qwen3:8b': { capabilities: ['chat', 'tools'] } })
  } as NodeJS.ProcessEnv), (async (input: string | URL | Request) => {
    calls.push(String(input));
    if (String(input).endsWith('/api/show')) return Response.json({ capabilities: ['completion', 'tools'] });
    return Response.json({ data: [{ id: 'qwen3:8b' }] });
  }) as typeof fetch);
  assert.equal(await registry.hasAvailableLocalModel('tools'), true);
  assert.deepEqual(calls, ['http://127.0.0.1:11411/v1/models', 'http://127.0.0.1:11411/api/show']);
  const probe = await registry.probe({ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1',
    modelCapabilities: { 'qwen3:8b': { capabilities: ['chat', 'tools'] } } });
  assert.deepEqual(probe.models[0]?.capabilities, ['chat', 'tools'], 'explicit local capabilities survive provider discovery');
});

test('provider URLs reject non-HTTPS remote endpoints and embedded credentials', () => {
  assert.throws(() => new ModelRegistry([{ id: 'bad', kind: 'local', baseUrl: 'http://example.com/v1' }]), /HTTPS/);
  assert.throws(() => new ModelRegistry([{ id: 'bad', kind: 'local', baseUrl: 'http://user:pass@localhost:11434/v1' }]), /credentials/);
});

test('discovery treats malformed catalog and provider outage as unavailable', async () => {
  const malformed = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://localhost:11434/v1' }],
    (async () => Response.json({ wrong: true })) as typeof fetch);
  assert.equal((await malformed.discover())[0]?.status, 'unavailable');
  const outage = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://localhost:11434/v1' }],
    (async () => { throw new Error('offline'); }) as typeof fetch);
  assert.equal((await outage.discover())[0]?.status, 'unavailable');
});

test('discovery accepts large bounded catalogs and rejects excessive provider model counts', async () => {
  const largeModels = Array.from({ length: 4100 }, (_, index) => ({ id: `model-${index}-${'x'.repeat(240)}` }));
  const catalogText = JSON.stringify({ data: largeModels });
  assert.ok(Buffer.byteLength(catalogText) > 1_000_000);
  const large = new ModelRegistry([{ id: 'gateway', kind: 'cloud-gateway', baseUrl: 'https://gateway.example/v1', apiKey: 'test' }],
    (async () => new Response(catalogText, { headers: { 'content-type': 'application/json' } })) as typeof fetch);
  const largeProbe = (await large.discover())[0];
  assert.equal(largeProbe?.status, 'available');
  assert.equal(largeProbe?.models.length, 4100);

  const excessive = new ModelRegistry([{ id: 'gateway', kind: 'cloud-gateway', baseUrl: 'https://gateway.example/v1', apiKey: 'test' }],
    (async () => Response.json({ data: Array.from({ length: 10_001 }, (_, index) => ({ id: `m-${index}` })) })) as typeof fetch);
  assert.equal((await excessive.discover())[0]?.status, 'unavailable');
});

test('streaming keeps local-only routing and rejects non-SSE providers', async () => {
  const calls: string[] = [];
  const fakeFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'qwen' }] });
    return new Response('data: {"choices":[{"delta":{"content":"READY"}}]}\n\ndata: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
  const registry = new ModelRegistry([
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://example.com/v1', apiKey: 'secret' },
    { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }
  ], fakeFetch);
  const response = await registry.streamChat('local-only', [{ role: 'user', content: 'Hi' }]);
  assert.match(await response.text(), /READY/);
  assert.equal(calls.at(-1), 'http://127.0.0.1:11411/v1/chat/completions');
  const bad = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request) => String(input).endsWith('/models')
      ? Response.json({ data: [{ id: 'qwen' }] }) : Response.json({ choices: [] })) as typeof fetch);
  await assert.rejects(bad.streamChat('local-only', [{ role: 'user', content: 'Hi' }]), /PROVIDER_NOT_STREAMING/);
});

test('authenticated SSE API forwards local chunks without gateway data transfer', async () => {
  const calls: string[] = [];
  const registry = new ModelRegistry([
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://example.com/v1', apiKey: 'cloud-key' },
    { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }
  ], (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith('/models')) return Response.json({ data: [{ id: url.includes('11411') ? 'local-model' : 'cloud-model' }] });
    return new Response('data: {"choices":[{"delta":{"content":"LOCAL"}}]}\n\ndata: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch);
  const store = new Store(':memory:');
  try {
    const app = createApi(store, 'long-test-token-over-thirty-two-characters', registry);
    const body = JSON.stringify({ privacy: 'local-only', messages: [{ role: 'user', content: 'private' }] });
    assert.equal((await app.request('/v1/chat/stream', { method: 'POST', body })).status, 401);
    const response = await app.request('/v1/chat/stream', { method: 'POST', body,
      headers: { authorization: 'Bearer long-test-token-over-thirty-two-characters', 'content-type': 'application/json' } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/);
    assert.match(await response.text(), /LOCAL/);
    assert.equal(calls.at(-1), 'http://127.0.0.1:11411/v1/chat/completions');
  } finally { store.close(); }
});

test('provider selection disambiguates duplicate model IDs', async () => {
  const calls: string[] = [];
  const registry = new ModelRegistry([
    { id: 'a', kind: 'cloud-gateway', baseUrl: 'https://a.example/v1', apiKey: 'key-a' },
    { id: 'b', kind: 'cloud-gateway', baseUrl: 'https://b.example/v1', apiKey: 'key-b' }
  ], (async (input: string | URL | Request) => {
    calls.push(String(input));
    return String(input).endsWith('/models') ? Response.json({ data: [{ id: 'same-model' }] }) : Response.json({ choices: [] });
  }) as typeof fetch);
  await registry.chat('cloud-assisted', [{ role: 'user', content: 'Hi' }], 'same-model', 'b');
  assert.equal(calls.at(-1), 'https://b.example/v1/chat/completions');
  await assert.rejects(registry.chat('local-only', [{ role: 'user', content: 'private' }], 'same-model', 'b'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/);
});

test('tool calling stays on selected local provider and honors cancellation', async () => {
  const calls: string[] = [];
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1',
    modelCapabilities: { 'qwen2.5:1.5b': { capabilities: ['chat', 'tools'] } } }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push(String(input));
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'qwen2.5:1.5b' }] });
      const body = JSON.parse(String(init?.body));
      assert.equal(body.tool_choice, 'auto');
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name: 'task_recordCompletion', arguments: '{"evidence":"done"}' } }] } }] });
    }) as typeof fetch);
  const result = await registry.chatWithTools('local-only', [{ role: 'user', content: 'Task' }], [
    { type: 'function', function: { name: 'task_recordCompletion', parameters: { type: 'object' } } }
  ]);
  assert.equal(result.choices[0].message.tool_calls[0].function.name, 'task_recordCompletion');
  assert.equal(calls.at(-1), 'http://127.0.0.1:11411/v1/chat/completions');
  const controller = new AbortController(); controller.abort();
  await assert.rejects(registry.chatWithTools('local-only', [{ role: 'user', content: 'private' }], [], undefined, undefined, controller.signal));
});

test('capability metadata excludes unsupported models and routes tool calls to a capable local model', async () => {
  const requests: string[] = [];
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [
        { id: 'embedding-only', capabilities: ['embedding'] },
        { id: 'chat-only', capabilities: ['chat'] },
        { id: 'tool-model', capabilities: ['chat', 'tools'] }
      ] });
      const body = JSON.parse(String(init?.body)) as { model: string };
      requests.push(body.model);
      return Response.json({ choices: [{ message: { content: 'ok' } }] });
    }) as typeof fetch);
  assert.deepEqual((await registry.discover())[0]?.models[0]?.capabilities, ['embedding']);
  assert.equal((await registry.select('local-only')).model.id, 'chat-only');
  await registry.chatWithTools('local-only', [{ role: 'user', content: 'Use a tool' }], []);
  assert.deepEqual(requests, ['tool-model']);
  await assert.rejects(registry.chatWithTools('local-only', [{ role: 'user', content: 'Use a tool' }], [], 'chat-only'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/);
});

test('chat falls back only within privacy policy and respects explicit selection', async () => {
  const calls: string[] = [];
  const registry = new ModelRegistry([
    { id: 'local-a', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' },
    { id: 'local-b', kind: 'local', baseUrl: 'http://127.0.0.1:11412/v1' },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'http://127.0.0.1:3001/v1', apiKey: 'private-test-key' }
  ], (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: url.port }] });
    calls.push(url.port);
    return url.port === '11411' ? Response.json({ error: 'down' }, { status: 503 }) : Response.json({ choices: [{ message: { content: 'ok' } }] });
  }) as typeof fetch);
  await registry.chat('local-only', [{ role: 'user', content: 'private' }]);
  assert.deepEqual(calls, ['11411', '11411', '11412']);
  calls.length = 0;
  await assert.rejects(registry.chat('local-only', [{ role: 'user', content: 'private' }], '11411', 'local-a'), /PROVIDER_HTTP_503/);
  assert.deepEqual(calls, ['11411', '11411']);
  assert.ok(!calls.includes('3001'));
});

test('provider retries 429 and 5xx once before using the next authorized route', async () => {
  const calls = new Map<string, number>();
  const registry = new ModelRegistry([
    { id: 'first', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' },
    { id: 'second', kind: 'local', baseUrl: 'http://127.0.0.1:11412/v1' }
  ], (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: url.port }] });
    const count = (calls.get(url.port) ?? 0) + 1;
    calls.set(url.port, count);
    if (url.port === '11411') return new Response('busy', { status: count === 1 ? 429 : 503,
      headers: count === 1 ? { 'retry-after': '0' } : undefined });
    return Response.json({ choices: [{ message: { content: 'fallback' } }] });
  }) as typeof fetch, { retryDelayMs: 0 });
  const result = await registry.chat('local-only', [{ role: 'user', content: 'test' }]) as any;
  assert.equal(result.choices[0].message.content, 'fallback');
  assert.deepEqual([...calls], [['11411', 2], ['11412', 1]]);
});

test('overall route deadline leaves time for one retry on each provider before failover', async () => {
  const providers = [
    { id: 'first', kind: 'local' as const, baseUrl: 'http://127.0.0.1:11411/v1' },
    { id: 'second', kind: 'local' as const, baseUrl: 'http://127.0.0.1:11412/v1' },
    { id: 'third', kind: 'local' as const, baseUrl: 'http://127.0.0.1:11413/v1' }
  ];
  const calls: string[] = [];
  const registry = new ModelRegistry(providers, (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: url.port }] });
    calls.push(url.port);
    if (url.port !== '11413') return await new Promise<Response>((_resolve, reject) => {
      setTimeout(() => reject(new TypeError('transient connection reset')), 95);
    });
    return Response.json({ choices: [{ message: { content: 'fallback after both retries' } }] });
  }) as typeof fetch, { requestTimeoutMs: 100, retryDelayMs: 0 });

  const result = await registry.chat('local-only', [{ role: 'user', content: 'bounded route deadline' }]) as any;
  assert.equal(result.choices[0].message.content, 'fallback after both retries');
  assert.deepEqual(calls, ['11411', '11411', '11412', '11412', '11413']);
});

test('stalled and oversized JSON bodies fail over within one bounded operation', async () => {
  const calls: string[] = [];
  const registry = new ModelRegistry([
    { id: 'first', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' },
    { id: 'second', kind: 'local', baseUrl: 'http://127.0.0.1:11412/v1' }
  ], (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: url.port }] });
    calls.push(url.port);
    if (url.port === '11411') {
      if (calls.filter(port => port === '11411').length === 1) {
        return new Response(new ReadableStream<Uint8Array>({ pull: () => new Promise(() => {}) }));
      }
      return new Response('x'.repeat(2_000_001), { headers: { 'content-type': 'application/json' } });
    }
    return Response.json({ choices: [{ message: { content: 'bounded fallback' } }] });
  }) as typeof fetch, { requestTimeoutMs: 100, retryDelayMs: 0 });

  const first = await registry.chat('local-only', [{ role: 'user', content: 'stall test' }]) as any;
  assert.equal(first.choices[0].message.content, 'bounded fallback');
  calls.length = 0;
  const second = await registry.chat('local-only', [{ role: 'user', content: 'size test' }]) as any;
  assert.equal(second.choices[0].message.content, 'bounded fallback');
  assert.deepEqual(calls, ['11411', '11412']);
});

test('SSE fails over when the first chunk times out and bounds later stream data', async () => {
  let firstCalls = 0;
  const registry = new ModelRegistry([
    { id: 'first', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' },
    { id: 'second', kind: 'local', baseUrl: 'http://127.0.0.1:11412/v1' }
  ], (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: url.port }] });
    if (url.port === '11411') {
      firstCalls++;
      return new Response(new ReadableStream<Uint8Array>({ pull: () => new Promise(() => {}) }),
        { headers: { 'content-type': 'text/event-stream' } });
    }
    return new Response('data: ready\n\n', { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch, { requestTimeoutMs: 100, retryDelayMs: 0 });
  const response = await registry.streamChat('local-only', [{ role: 'user', content: 'test' }]);
  assert.match(await response.text(), /ready/);
  assert.equal(firstCalls, 1, 'After stream headers arrive, a first-chunk timeout fails over without replaying that request.');

  const oversized = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request) => String(input).endsWith('/models')
      ? Response.json({ data: [{ id: 'local' }] })
      : new Response(new Uint8Array(16_000_001), { headers: { 'content-type': 'text/event-stream' } })),
    { retryDelayMs: 0 });
  await assert.rejects(oversized.streamChat('local-only', [{ role: 'user', content: 'test' }]), /PROVIDER_STREAM_TOO_LARGE/);
});

test('caller cancellation aborts provider work without trying another route', async () => {
  const controller = new AbortController();
  let completionCalls = 0;
  let started!: () => void;
  const completionStarted = new Promise<void>(resolve => { started = resolve; });
  const registry = new ModelRegistry([
    { id: 'first', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' },
    { id: 'second', kind: 'local', baseUrl: 'http://127.0.0.1:11412/v1' }
  ], (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: url.port }] });
    completionCalls++;
    started();
    return await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    });
  }) as typeof fetch, { requestTimeoutMs: 100, retryDelayMs: 0 });
  const result = registry.chat('local-only', [{ role: 'user', content: 'cancel' }], undefined, undefined, controller.signal);
  await completionStarted;
  controller.abort(new Error('user cancelled'));
  await assert.rejects(result, /user cancelled/);
  assert.equal(completionCalls, 1);
});

test('caller cancellation closes a returned stream and does not replay partial output', async () => {
  const controller = new AbortController();
  let completionCalls = 0;
  const registry = new ModelRegistry([
    { id: 'first', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' },
    { id: 'second', kind: 'local', baseUrl: 'http://127.0.0.1:11412/v1' }
  ], (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: url.port }] });
    completionCalls++;
    return new Response(new ReadableStream<Uint8Array>({
      start(stream) { stream.enqueue(new TextEncoder().encode('data: partial\n\n')); },
      pull() { return new Promise(() => {}); }
    }), { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch, { requestTimeoutMs: 100, retryDelayMs: 0 });
  const response = await registry.streamChat('local-only', [{ role: 'user', content: 'stream' }], undefined, controller.signal);
  const reader = response.body!.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /partial/);
  controller.abort(new Error('stream cancelled'));
  await assert.rejects(reader.read(), /stream cancelled/);
  assert.equal(completionCalls, 1, 'A partial stream must not be replayed from another provider.');
});
