import assert from 'node:assert/strict';
import test from 'node:test';
import { ModelRegistry, providersFromEnvironment, type ProviderConfig } from '../src/models.js';

const local: ProviderConfig = { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' };
const gateway: ProviderConfig = { id: 'slow', kind: 'cloud-gateway', baseUrl: 'http://127.0.0.1:20128/v1', apiKey: 'fixture', catalogProbeTimeoutMs: 500 };

test('only OmniRoute receives the bounded environment catalog deadline by default', () => {
  const providers = (env: NodeJS.ProcessEnv) => providersFromEnvironment(env);
  assert.equal(providers({}).find(p => p.id === 'omniroute')?.catalogProbeTimeoutMs, 30_000);
  assert.equal(providers({}).find(p => p.id === 'freellmapi')?.catalogProbeTimeoutMs, undefined);
  assert.equal(providers({}).find(p => p.id === 'ollama')?.catalogProbeTimeoutMs, undefined);
  assert.equal(providers({ ECHA_OMNIROUTE_CATALOG_TIMEOUT_MS: '900' }).find(p => p.id === 'omniroute')?.catalogProbeTimeoutMs, 900);
  for (const value of ['0', '30001', 'invalid']) {
    assert.equal(providers({ ECHA_OMNIROUTE_CATALOG_TIMEOUT_MS: value }).find(p => p.id === 'omniroute')?.catalogProbeTimeoutMs, 30_000);
  }
});

test('catalog deadlines apply per provider and caller cancellation propagates', async () => {
  const fetcher = (async (_input: string | URL | Request, init?: RequestInit) => {
    const signal = init?.signal;
    if (!signal) throw new Error('missing signal');
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, 180);
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
    });
    return Response.json({ data: [{ id: 'fixture' }] });
  }) as typeof fetch;
  const registry = new ModelRegistry([local, gateway], fetcher, { probeTimeoutMs: 100 });
  assert.equal((await registry.probe(local)).status, 'unavailable');
  assert.equal((await registry.probe(gateway)).status, 'available');
  const controller = new AbortController();
  const pending = registry.probe(gateway, controller.signal);
  controller.abort(new Error('caller-cancelled'));
  await assert.rejects(pending, /caller-cancelled/u);
});
