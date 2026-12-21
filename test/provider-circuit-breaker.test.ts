import assert from 'node:assert/strict';
import test from 'node:test';
import { ProviderCircuitBreaker } from '../src/provider-circuit-breaker.js';
import { ModelRegistry } from '../src/models.js';

test('circuits isolate providers, enforce a single half-open probe and ignore stale completions', () => {
  let now = 0;
  const breaker = new ProviderCircuitBreaker(() => now, 2, 100, 2);
  const stale = breaker.acquire('a')!;
  breaker.acquire('a')!.finish('failure');
  breaker.acquire('a')!.finish('failure');
  stale.finish('success');
  assert.equal(breaker.acquire('a'), undefined);
  breaker.acquire('b')!.finish('success');
  assert.equal(breaker.acquire('c'), undefined);
  now = 100;
  const probe = breaker.acquire('a')!;
  assert.ok(probe);
  assert.equal(breaker.acquire('a'), undefined);
  probe.finish('failure');
  assert.equal(breaker.acquire('a'), undefined);
  now = 200;
  breaker.acquire('a')!.finish('ignored');
  breaker.acquire('a')!.finish('success');
  assert.ok(breaker.acquire('a'));
});

test('ignored outcomes and successful calls do not accumulate failures', () => {
  const breaker = new ProviderCircuitBreaker(Date.now, 2, 100);
  for (const outcome of ['failure', 'ignored', 'success', 'failure', 'ignored'] as const) breaker.acquire('a')!.finish(outcome);
  assert.ok(breaker.acquire('a'));
  assert.throws(() => new ProviderCircuitBreaker(Date.now, 0), RangeError);
});

test('registry skips open routes while retaining local-only and explicit selection', async () => {
  let now = 0;
  const breaker = new ProviderCircuitBreaker(() => now, 1, 100);
  const calls: string[] = [];
  const configs = [
    { id: 'first', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' },
    { id: 'second', kind: 'local', baseUrl: 'http://127.0.0.1:11435/v1' },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://cloud.example/v1', apiKey: 'fixture' }
  ] as const;
  const registry = new ModelRegistry([...configs], (async input => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith('/models')) return Response.json({ data: [{ id: url.includes('11434') ? 'first-model' : 'second-model' }] });
    if (url.includes('11434')) return new Response(null, { status: 503 });
    return Response.json({ choices: [{ message: { content: 'ok' } }] });
  }) as typeof fetch, { circuitBreaker: breaker, retryDelayMs: 0 });
  await registry.chat('local-only', [{ role: 'user', content: 'test' }]);
  const firstCalls = calls.filter(url => url.includes('11434') && url.endsWith('/chat/completions')).length;
  assert.equal(firstCalls, 2, 'existing bounded HTTP retry remains');
  await registry.chat('local-only', [{ role: 'user', content: 'test' }]);
  assert.equal(calls.filter(url => url.includes('11434') && url.endsWith('/chat/completions')).length, firstCalls);
  await assert.rejects(registry.chat('local-only', [], 'first-model', 'first'), /PROVIDER_CIRCUIT_OPEN/u);
  assert.ok(calls.every(url => !url.includes('cloud.example')));
  now = 100;
  await assert.rejects(registry.chat('local-only', [], 'first-model', 'first'), /PROVIDER_HTTP_503/u);
});

test('caller cancellation does not open a provider circuit', async () => {
  const breaker = new ProviderCircuitBreaker(Date.now, 1, 1000);
  let started!: () => void;
  const entered = new Promise<void>(resolve => { started = resolve; });
  const controller = new AbortController();
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }],
    (async (input, init) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'model' }] });
      started();
      return await new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true }));
    }) as typeof fetch, { circuitBreaker: breaker });
  const pending = registry.chat('local-only', [], undefined, undefined, controller.signal);
  await entered;
  controller.abort(new Error('caller cancelled'));
  await assert.rejects(pending, /caller cancelled/u);
  assert.ok(breaker.acquire('local'), 'caller cancellation does not mark the provider unhealthy');
});
