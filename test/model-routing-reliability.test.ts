import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelRegistry, type ProviderConfig } from '../src/models.js';

const messages = [{ role: 'user', content: 'Reliability test prompt' }];
const tool = { type: 'function' as const, function: { name: 'lookup', parameters: { type: 'object' } } };

function requestUrl(input: string | URL | Request): URL {
  return new URL(input instanceof Request ? input.url : String(input));
}

function localAndCloudProviders(): ProviderConfig[] {
  return [
    { id: 'local-primary', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' },
    { id: 'local-secondary', kind: 'local', baseUrl: 'http://127.0.0.1:11412/v1' },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'http://127.0.0.1:20128/v1', apiKey: 'test-only-key' }
  ];
}

function catalogResponse(provider: ProviderConfig): Response {
  const id = provider.id === 'local-primary' ? 'primary-model'
    : provider.id === 'local-secondary' ? 'secondary-model' : 'cloud-model';
  return Response.json({ data: [{ id, capabilities: ['chat', 'tools'] }] });
}

function responseForRoute(providerId: string, init?: RequestInit): Response {
  const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
  return Response.json({ choices: [{ message: { content: `served by ${providerId}:${body.model}` } }] });
}

type CancellableChat = (privacy: 'local-only', messages: Array<{ role: string; content: string }>,
  requestedModel?: string, requestedProvider?: string, signal?: AbortSignal) => Promise<unknown>;

function chatWithCallerSignal(registry: ModelRegistry, signal: AbortSignal): Promise<unknown> {
  // This is the proposed signal-last public signature; the current chat() method has no signal parameter.
  return (registry.chat as unknown as CancellableChat).call(registry, 'local-only', messages, undefined, undefined, signal);
}

async function settleWithin<T>(promise: Promise<T>, milliseconds: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), milliseconds); })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

test('selection prefers models that declare the requested capability and excludes incompatible models', async () => {
  const provider: ProviderConfig = { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' };
  const calls: Array<{ model: string; tools: boolean }> = [];
  const registry = new ModelRegistry([provider], (async (input: string | URL | Request, init?: RequestInit) => {
    const url = requestUrl(input);
    if (url.pathname.endsWith('/models')) return Response.json({ data: [
      { id: 'legacy-model' },
      { id: 'embedding-only', capabilities: ['embedding'] },
      { id: 'tools-capable', capabilities: ['chat', 'tools'] },
      { id: 'vision-only', capabilities: ['vision'] }
    ] });
    const body = JSON.parse(String(init?.body ?? '{}')) as { model: string; tools?: unknown[] };
    calls.push({ model: body.model, tools: Array.isArray(body.tools) });
    return responseForRoute(provider.id, init);
  }) as typeof fetch);

  assert.equal((await registry.select('local-only')).model.id, 'tools-capable',
    'an explicit chat-capable model should be preferred over a legacy model with unknown capabilities');
  assert.equal((await registry.select('local-only', undefined, undefined, 'vision')).model.id, 'vision-only');
  assert.equal((await registry.select('local-only', undefined, undefined, 'embedding')).model.id, 'embedding-only');
  await registry.chatWithTools('local-only', messages, [tool]);
  assert.deepEqual(calls, [{ model: 'tools-capable', tools: true }]);
  await assert.rejects(registry.select('local-only', 'embedding-only', undefined, 'tools'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/);
});

for (const scenario of [
  { name: 'HTTP 429', fail: () => Response.json({ error: 'rate limited' }, { status: 429 }) },
  { name: 'HTTP 503', fail: () => Response.json({ error: 'upstream unavailable' }, { status: 503 }) },
  { name: 'network failure', fail: () => { throw new TypeError('simulated connection reset'); } }
]) {
  test(`local-only chat fails over after ${scenario.name} without routing task data to cloud`, async () => {
    const chatCalls: Array<{ providerId: string; model: string }> = [];
    const registry = new ModelRegistry(localAndCloudProviders(), (async (input: string | URL | Request, init?: RequestInit) => {
      const url = requestUrl(input);
      const provider = localAndCloudProviders().find(candidate => new URL(candidate.baseUrl).port === url.port)!;
      if (url.pathname.endsWith('/models')) return catalogResponse(provider);
      const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
      chatCalls.push({ providerId: provider.id, model: body.model });
      if (provider.id === 'local-primary') return scenario.fail();
      if (provider.id === 'cloud') throw new Error('cloud chat route must not be called in local-only mode');
      return responseForRoute(provider.id, init);
    }) as typeof fetch, { retryDelayMs: 0 });

    const result = await registry.chat('local-only', messages);
    assert.match(JSON.stringify(result), /local-secondary:secondary-model/);
    assert.deepEqual(chatCalls, [
      { providerId: 'local-primary', model: 'primary-model' },
      { providerId: 'local-primary', model: 'primary-model' },
      { providerId: 'local-secondary', model: 'secondary-model' }
    ], `${scenario.name} gets exactly one same-provider retry before local failover`);
    assert.ok(chatCalls.every(call => call.providerId.startsWith('local-')));
  });
}

test('explicit model and provider selections never fall through to another route', async () => {
  const chatCalls: Array<{ providerId: string; model: string }> = [];
  const providers = localAndCloudProviders();
  const registry = new ModelRegistry(providers, (async (input: string | URL | Request, init?: RequestInit) => {
    const url = requestUrl(input);
    const provider = providers.find(candidate => new URL(candidate.baseUrl).port === url.port)!;
    if (url.pathname.endsWith('/models')) return catalogResponse(provider);
    const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
    chatCalls.push({ providerId: provider.id, model: body.model });
    return Response.json({ error: 'unavailable' }, { status: 503 });
  }) as typeof fetch);

  await assert.rejects(registry.chat('local-only', messages, 'secondary-model'), /PROVIDER_HTTP_503/);
  assert.deepEqual(chatCalls, [
    { providerId: 'local-secondary', model: 'secondary-model' },
    { providerId: 'local-secondary', model: 'secondary-model' }
  ], 'an explicitly selected model receives one retry but never changes route');

  chatCalls.length = 0;
  await assert.rejects(registry.chat('local-only', messages, undefined, 'local-primary'), /PROVIDER_HTTP_503/);
  assert.deepEqual(chatCalls, [
    { providerId: 'local-primary', model: 'primary-model' },
    { providerId: 'local-primary', model: 'primary-model' }
  ], 'an explicitly selected provider receives one retry but never changes route');
  assert.ok(chatCalls.every(call => call.providerId.startsWith('local-')), 'local-only routing must exclude cloud providers');
});

for (const scenario of [
  { operation: 'tool calls', status: 401 },
  { operation: 'streaming chat', status: 403 }
]) {
  test(`local-only ${scenario.operation} fail over after HTTP ${scenario.status} without calling cloud`, async () => {
    const providers = localAndCloudProviders();
    const attempts: Array<{ providerId: string; model: string }> = [];
    const registry = new ModelRegistry(providers, (async (input: string | URL | Request, init?: RequestInit) => {
      const url = requestUrl(input);
      const provider = providers.find(candidate => new URL(candidate.baseUrl).port === url.port)!;
      if (url.pathname.endsWith('/models')) return catalogResponse(provider);
      const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
      attempts.push({ providerId: provider.id, model: body.model });
      if (provider.id === 'local-primary') return new Response('authentication rejected', { status: scenario.status });
      if (provider.id === 'cloud') throw new Error('cloud route must not receive a local-only request');
      if (scenario.operation === 'streaming chat') {
        return new Response('data: local fallback\n\n', { headers: { 'content-type': 'text/event-stream' } });
      }
      return Response.json({ choices: [{ message: { content: 'served by local-secondary' } }] });
    }) as typeof fetch);

    if (scenario.operation === 'streaming chat') {
      const response = await registry.streamChat('local-only', messages);
      assert.match(await response.text(), /local fallback/);
    } else {
      const response = await registry.chatWithTools('local-only', messages, [tool]);
      assert.match(JSON.stringify(response), /local-secondary/);
    }
    assert.deepEqual(attempts, [
      { providerId: 'local-primary', model: 'primary-model' },
      { providerId: 'local-secondary', model: 'secondary-model' }
    ]);
    assert.ok(attempts.every(attempt => attempt.providerId.startsWith('local-')));
  });
}

test('explicit model and provider selections remain pinned after stream and tool-call auth failures', async () => {
  const providers = localAndCloudProviders();
  const attempts: Array<{ providerId: string; model: string }> = [];
  const registry = new ModelRegistry(providers, (async (input: string | URL | Request, init?: RequestInit) => {
    const url = requestUrl(input);
    const provider = providers.find(candidate => new URL(candidate.baseUrl).port === url.port)!;
    if (url.pathname.endsWith('/models')) return catalogResponse(provider);
    const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
    attempts.push({ providerId: provider.id, model: body.model });
    return new Response('authentication rejected', { status: provider.id === 'cloud' ? 401 : 403 });
  }) as typeof fetch);

  await assert.rejects(registry.streamChat('cloud-assisted', messages, 'cloud-model'), /PROVIDER_HTTP_401/);
  assert.deepEqual(attempts, [{ providerId: 'cloud', model: 'cloud-model' }],
    'an explicitly selected model must not fall through to another provider');

  attempts.length = 0;
  await assert.rejects(registry.chatWithTools('cloud-assisted', messages, [tool], undefined, 'cloud'), /PROVIDER_HTTP_401/);
  assert.deepEqual(attempts, [{ providerId: 'cloud', model: 'cloud-model' }],
    'an explicitly selected provider must not fall through to another route');
});

test('ordinary chat caller cancellation stops provider discovery promptly', async () => {
  const controller = new AbortController();
  const providers = localAndCloudProviders().slice(0, 2);
  const probeSignals: AbortSignal[] = [];
  const releaseProbes: Array<() => void> = [];
  const chatCalls: string[] = [];
  let markProbesStarted!: () => void;
  const probesStarted = new Promise<void>(resolve => { markProbesStarted = resolve; });
  let probeCount = 0;
  const registry = new ModelRegistry(providers, (async (input: string | URL | Request, init?: RequestInit) => {
    const url = requestUrl(input);
    const provider = providers.find(candidate => new URL(candidate.baseUrl).port === url.port)!;
    if (url.pathname.endsWith('/models')) {
      const signal = init?.signal;
      assert.ok(signal);
      probeSignals.push(signal);
      const response = new Promise<Response>((resolve, reject) => {
        let settled = false;
        releaseProbes.push(() => {
          if (settled) return;
          settled = true;
          resolve(catalogResponse(provider));
        });
        const abort = () => {
          if (settled) return;
          settled = true;
          reject(signal.reason);
        };
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
      });
      if (++probeCount === providers.length) markProbesStarted();
      return await response;
    }
    chatCalls.push(provider.id);
    return responseForRoute(provider.id, init);
  }) as typeof fetch);

  const pending = chatWithCallerSignal(registry, controller.signal).then(
    value => ({ kind: 'resolved' as const, value }),
    error => ({ kind: 'rejected' as const, error })
  );
  await probesStarted;
  controller.abort(new Error('cancel during provider discovery'));
  let outcome = await settleWithin(pending, 100);
  if (!outcome) {
    for (const release of releaseProbes) release();
    outcome = await pending;
  }

  assert.ok(probeSignals.every(signal => signal.aborted), 'the caller signal should abort each active provider probe');
  assert.equal(outcome.kind, 'rejected', 'cancelled discovery must stop before a completion request');
  assert.deepEqual(chatCalls, []);
});

test('ordinary chat caller cancellation stops an in-flight completion without failing over', async () => {
  const controller = new AbortController();
  const providers = localAndCloudProviders();
  const chatCalls: string[] = [];
  let primarySignal: AbortSignal | undefined;
  let markStarted!: () => void;
  const started = new Promise<void>(resolve => { markStarted = resolve; });
  let releasePrimary!: (response: Response) => void;
  const registry = new ModelRegistry(providers, (async (input: string | URL | Request, init?: RequestInit) => {
    const url = requestUrl(input);
    const provider = providers.find(candidate => new URL(candidate.baseUrl).port === url.port)!;
    if (url.pathname.endsWith('/models')) return catalogResponse(provider);
    chatCalls.push(provider.id);
    if (provider.id !== 'local-primary') return responseForRoute(provider.id, init);
    primarySignal = init?.signal ?? undefined;
    markStarted();
    return await new Promise<Response>((resolve, reject) => {
      releasePrimary = resolve;
      const signal = init?.signal;
      if (!signal) return;
      const abort = () => reject(signal.reason);
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    });
  }) as typeof fetch);

  const pending = chatWithCallerSignal(registry, controller.signal).then(
    value => ({ kind: 'resolved' as const, value }),
    error => ({ kind: 'rejected' as const, error })
  );
  await started;
  controller.abort(new Error('cancel during completion'));
  let outcome = await settleWithin(pending, 100);
  if (!outcome) {
    releasePrimary(responseForRoute('local-primary'));
    outcome = await pending;
  }

  assert.ok(primarySignal?.aborted, 'the caller signal should abort the active completion request');
  assert.equal(outcome.kind, 'rejected');
  assert.deepEqual(chatCalls, ['local-primary'], 'cancellation must not be treated as a retryable provider failure');
});

test('ordinary chat retries one transient fetch TypeError once on the same provider', async () => {
  const providers = localAndCloudProviders();
  const chatCalls: string[] = [];
  let primaryAttempts = 0;
  const registry = new ModelRegistry(providers, (async (input: string | URL | Request, init?: RequestInit) => {
    const url = requestUrl(input);
    const provider = providers.find(candidate => new URL(candidate.baseUrl).port === url.port)!;
    if (url.pathname.endsWith('/models')) return catalogResponse(provider);
    chatCalls.push(provider.id);
    if (provider.id === 'local-primary' && ++primaryAttempts === 1) throw new TypeError('transient socket reset');
    return responseForRoute(provider.id, init);
  }) as typeof fetch, { retryDelayMs: 0 });

  const result = await registry.chat('local-only', messages);
  assert.match(JSON.stringify(result), /local-primary:primary-model/);
  assert.deepEqual(chatCalls, ['local-primary', 'local-primary'], 'one transient TypeError gets one same-route retry');
});

test('tool-call failover retains local-only policy and the declared tools schema', async () => {
  const providers = localAndCloudProviders();
  const declaredTools = [tool, {
    type: 'function' as const,
    function: { name: 'search', parameters: { type: 'object', properties: { query: { type: 'string' } } } }
  }];
  const chatCalls: Array<{ providerId: string; model: string; tools: unknown }> = [];
  const registry = new ModelRegistry(providers, (async (input: string | URL | Request, init?: RequestInit) => {
    const url = requestUrl(input);
    const provider = providers.find(candidate => new URL(candidate.baseUrl).port === url.port)!;
    if (url.pathname.endsWith('/models')) return catalogResponse(provider);
    const body = JSON.parse(String(init?.body ?? '{}')) as { model: string; tools: unknown };
    chatCalls.push({ providerId: provider.id, model: body.model, tools: body.tools });
    if (provider.id === 'local-primary') return Response.json({ error: 'temporary overload' }, { status: 503 });
    if (provider.id === 'cloud') throw new Error('cloud tool route must not be called in local-only mode');
    return Response.json({ choices: [{ message: { tool_calls: [
      { type: 'function', function: { name: 'lookup', arguments: '{"value":"ok"}' } }
    ] } }] });
  }) as typeof fetch);

  const outcome = await registry.chatWithTools('local-only', messages, declaredTools).then(
    result => ({ kind: 'resolved' as const, result }),
    error => ({ kind: 'rejected' as const, error })
  );
  assert.equal(outcome.kind, 'resolved', 'a retryable provider failure should route tool calling to another capable local model');
  assert.deepEqual(chatCalls.map(call => [call.providerId, call.model]), [
    ['local-primary', 'primary-model'],
    ['local-primary', 'primary-model'],
    ['local-secondary', 'secondary-model']
  ]);
  assert.deepEqual(chatCalls.map(call => call.tools), [declaredTools, declaredTools, declaredTools]);
  assert.ok(chatCalls.every(call => call.providerId.startsWith('local-')));
});

test('caller cancellation interrupts an in-flight tool request without trying another provider', async () => {
  const controller = new AbortController();
  const reason = new Error('caller cancelled');
  let markStarted!: () => void;
  const started = new Promise<void>(resolve => { markStarted = resolve; });
  const chatProviders: string[] = [];
  const providers = localAndCloudProviders();
  const registry = new ModelRegistry(providers, (async (input: string | URL | Request, init?: RequestInit) => {
    const url = requestUrl(input);
    const provider = providers.find(candidate => new URL(candidate.baseUrl).port === url.port)!;
    if (url.pathname.endsWith('/models')) return catalogResponse(provider);
    chatProviders.push(provider.id);
    const signal = init?.signal;
    assert.ok(signal, 'the public tool-call signal must reach fetch');
    markStarted();
    return await new Promise<Response>((_resolve, reject) => {
      const abort = () => reject(signal.reason);
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    });
  }) as typeof fetch);

  const pending = registry.chatWithTools('local-only', messages, [tool], undefined, undefined, controller.signal);
  const expectedCancellation = assert.rejects(pending, error => error === reason);
  await started;
  controller.abort(reason);
  await expectedCancellation;
  assert.deepEqual(chatProviders, ['local-primary']);
});

test('streamChat surfaces a mid-stream provider error after delivered bytes without retrying another provider', async () => {
  const chatProviders: string[] = [];
  const failure = new Error('provider stream disconnected');
  const encoder = new TextEncoder();
  let streamController!: ReadableStreamDefaultController<Uint8Array>;
  const providers = localAndCloudProviders();
  const registry = new ModelRegistry(providers, (async (input: string | URL | Request, init?: RequestInit) => {
    const url = requestUrl(input);
    const provider = providers.find(candidate => new URL(candidate.baseUrl).port === url.port)!;
    if (url.pathname.endsWith('/models')) return catalogResponse(provider);
    chatProviders.push(provider.id);
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        streamController = stream;
        stream.enqueue(encoder.encode('data: partial-answer\n\n'));
      }
    });
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch);

  const response = await registry.streamChat('local-only', messages);
  const reader = response.body!.getReader();
  const firstChunk = await reader.read();
  assert.equal(new TextDecoder().decode(firstChunk.value), 'data: partial-answer\n\n');
  streamController.error(failure);
  await assert.rejects(reader.read(), error => error === failure);
  assert.deepEqual(chatProviders, ['local-primary'], 'a partial stream must not be replayed from another provider');
});

test('streamChat fails over on retryable HTTP failure before delivering any bytes', async () => {
  const providers = localAndCloudProviders();
  const chatProviders: string[] = [];
  const registry = new ModelRegistry(providers, (async (input: string | URL | Request) => {
    const url = requestUrl(input);
    const provider = providers.find(candidate => new URL(candidate.baseUrl).port === url.port)!;
    if (url.pathname.endsWith('/models')) return catalogResponse(provider);
    chatProviders.push(provider.id);
    if (provider.id === 'local-primary') return Response.json({ error: 'temporary overload' }, { status: 503 });
    if (provider.id === 'cloud') throw new Error('cloud stream route must not be called in local-only mode');
    const body = new ReadableStream<Uint8Array>({
      start(stream) { stream.enqueue(new TextEncoder().encode('data: secondary-answer\n\n')); stream.close(); }
    });
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch);

  const outcome = await registry.streamChat('local-only', messages).then(
    response => ({ kind: 'resolved' as const, response }),
    error => ({ kind: 'rejected' as const, error })
  );
  assert.equal(outcome.kind, 'resolved', 'a retryable pre-stream failure should fall through before any bytes are committed');
  if (outcome.kind === 'resolved') {
    assert.equal(await outcome.response.text(), 'data: secondary-answer\n\n');
  }
  assert.deepEqual(chatProviders, ['local-primary', 'local-primary', 'local-secondary'],
    'retry the primary local provider once, then fail over without routing to cloud');
});
