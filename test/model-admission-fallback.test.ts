import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelRegistry } from '../src/models.js';
import type { LocalInferenceCoordinator } from '../src/local-inference-coordinator.js';

const fixtureCredential = 'fixture';
const configs = [
  { id: 'first', kind: 'local' as const, baseUrl: 'http://127.0.0.1:12001/v1' },
  { id: 'second', kind: 'local' as const, baseUrl: 'http://127.0.0.1:12002/v1' },
  { id: 'cloud', kind: 'cloud-gateway' as const, baseUrl: 'https://gateway.example/v1', apiKey: fixtureCredential }
];
const messages = [{ role: 'user', content: 'hello' }];
const tools = [{ type: 'function' as const, function: { name: 'read', parameters: { type: 'object' } } }];

function fixture(failure = 'LOCAL_COORDINATOR_TIMEOUT', streaming = false) {
  const attempts: string[] = [];
  const acquisitions: string[] = [];
  const coordinator = { async acquire(resource: string) {
    acquisitions.push(resource);
    if (resource.includes('12001')) throw new Error(failure);
    return { signal: new AbortController().signal, assertOwned() {}, release() {} };
  } } as unknown as LocalInferenceCoordinator;
  const fetcher: typeof fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: 'model', capabilities: ['chat', 'tools'] }] });
    attempts.push(url.origin);
    if (url.port === '12002') return streaming
      ? new Response('data: ok\n\n', { headers: { 'content-type': 'text/event-stream' } })
      : Response.json({ choices: [{ message: { content: 'ok' } }] });
    throw new Error('Unexpected inference');
  };
  return { registry: new ModelRegistry(configs, fetcher, { localCoordinator: coordinator }), attempts, acquisitions };
}

test('busy coordinated resources fail over for streaming without contacting cloud', async () => {
  const f = fixture('LOCAL_COORDINATOR_TIMEOUT', true);
  assert.match(await (await f.registry.streamChat('local-only', messages)).text(), /ok/u);
  assert.deepEqual(f.attempts, ['http://127.0.0.1:12002']);
  assert.equal(f.acquisitions.length, 2);
});

for (const mode of ['chat', 'tools'] as const) {
  test(`${mode} can use an eligible route when the first admission times out`, async () => {
    const f = fixture();
    const result = mode === 'chat' ? await f.registry.chat('local-only', messages) : await f.registry.chatWithTools('local-only', messages, tools);
    assert.ok(result);
    assert.deepEqual(f.attempts, ['http://127.0.0.1:12002']);
  });
}

test('explicit selections remain pinned and coordinator configuration errors fail closed', async () => {
  const pinned = fixture();
  await assert.rejects(pinned.registry.chat('local-only', messages, 'model', 'first'), /LOCAL_COORDINATOR_TIMEOUT/u);
  assert.deepEqual(pinned.attempts, []);
  const invalid = fixture('LOCAL_COORDINATOR_CAPACITY_MISMATCH');
  await assert.rejects(invalid.registry.chat('local-only', messages), /CAPACITY_MISMATCH/u);
  assert.equal(invalid.acquisitions.length, 1);
});

test('caller cancellation during admission never tries a second provider', async () => {
  const controller = new AbortController();
  let entered!: () => void;
  const ready = new Promise<void>(resolve => { entered = resolve; });
  const coordinator = { async acquire(_resource: string, signal: AbortSignal) {
    entered();
    return await new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('LOCAL_COORDINATOR_CANCELLED')), { once: true }));
  } } as unknown as LocalInferenceCoordinator;
  let posts = 0;
  const registry = new ModelRegistry(configs, (async input => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'model' }] });
    posts++; return Response.json({});
  }) as typeof fetch, { localCoordinator: coordinator });
  const pending = registry.chat('local-only', messages, undefined, undefined, controller.signal);
  await ready; controller.abort(new Error('user cancelled'));
  await assert.rejects(pending, /user cancelled/u);
  assert.equal(posts, 0);
});
