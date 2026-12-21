import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelRegistry } from '../src/models.js';

const format = { name: 'answer', schema: { type: 'object', properties: { answer: { type: 'integer' } }, required: ['answer'], additionalProperties: false } };
const messages = [{ role: 'user', content: 'Hello' }];
const tool = { type: 'function' as const, function: { name: 'read', parameters: { type: 'object' } } };

test('unknown legacy catalogs can chat but cannot invoke tools, structured output or reasoning', async () => {
  let posts = 0;
  const registry = new ModelRegistry([{ id: 'legacy', kind: 'local', baseUrl: 'http://127.0.0.1:1234/v1' }],
    (async input => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'legacy' }] });
      posts++; return Response.json({ choices: [{ message: { content: 'Hello' } }] });
    }) as typeof fetch);
  assert.ok(await registry.chat('local-only', messages));
  await assert.rejects(registry.chatWithTools('local-only', messages, [tool]), /NO_AVAILABLE_MODEL/u);
  await assert.rejects(registry.chat('local-only', messages, undefined, undefined, undefined, format), /NO_AVAILABLE_MODEL/u);
  await assert.rejects(registry.chat('local-only', messages, 'legacy', 'legacy', undefined, undefined, 'high'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/u);
  assert.equal(posts, 1);
});

test('Ollama show enriches only live evidence, honors declarations, caches and excludes remote models', async () => {
  const calls: string[] = [];
  const registry = new ModelRegistry([{ id: 'ollama', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1',
    modelCapabilities: { declared: { capabilities: ['chat', 'structured-output'] } } }], (async (input, init) => {
    const url = String(input); calls.push(url);
    if (url.endsWith('/models')) return Response.json({ data: ['native', 'declared', 'proxy', 'model:cloud'].map(id => ({ id })) });
    if (url.endsWith('/api/show')) {
      assert.equal(init?.redirect, 'error');
      const { model } = JSON.parse(String(init?.body)) as { model: string };
      return Response.json(model === 'proxy' ? { remote_host: 'https://cloud.example', capabilities: ['completion', 'tools'] }
        : { capabilities: ['completion', 'tools', 'vision', 'thinking'] });
    }
    return Response.json({ choices: [{ message: { content: 'Hello' } }] });
  }) as typeof fetch);
  const probe = await registry.discoverForPrivacy('local-only');
  assert.deepEqual(probe[0]?.models.map(model => model.id), ['native', 'declared']);
  assert.deepEqual(probe[0]?.models[0]?.capabilities, ['chat', 'tools', 'vision']);
  assert.deepEqual(probe[0]?.models[1]?.capabilities, ['chat', 'structured-output']);
  assert.equal(probe[0]?.models[1]?.capabilitySource, 'operator-declared');
  await registry.discoverForPrivacy('local-only', true);
  assert.equal(calls.filter(url => url.endsWith('/api/show')).length, 3, 'successful show results are cached');
  await assert.rejects(registry.select('local-only', 'native', 'ollama', 'structured-output'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/u);
  await assert.rejects(registry.select('local-only', 'native', 'ollama', 'reasoning-effort'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/u);
});

test('Ollama show failure, oversized response and cancellation cannot grant capabilities or locality', async () => {
  let showCalls = 0;
  const registry = new ModelRegistry([{ id: 'ollama', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }],
    (async input => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'unknown' }] });
      showCalls++; return new Response('x'.repeat(256_001));
    }) as typeof fetch, { probeTimeoutMs: 100 });
  assert.deepEqual((await registry.discoverForPrivacy('local-only'))[0]?.models, []);
  await assert.rejects(registry.chatWithTools('local-only', messages, [tool]), /NO_AVAILABLE_MODEL/u);
  assert.ok(showCalls > 0);
  const controller = new AbortController();
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const hanging = new ModelRegistry([{ id: 'ollama', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }],
    (async input => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'unknown' }] });
      entered(); return await new Promise<Response>(() => {});
    }) as typeof fetch);
  const pending = hanging.discoverForPrivacy('local-only', false, controller.signal);
  await started; controller.abort(new Error('cancelled'));
  await assert.rejects(pending, /cancelled/u);
});

test('cached Ollama entries are rechecked before any text or tool payload is sent', async () => {
  let remote = false;
  const posts: string[] = [];
  const registry = new ModelRegistry([{ id: 'local-probe', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1',
    ollamaOptions: { contextTokens: 4096, keepAliveSeconds: 60, maxOutputTokens: 256, cpuFallback: false },
    modelCapabilities: { selected: { capabilities: ['chat', 'tools'] } } }], (async input => {
    const path = new URL(String(input)).pathname;
    if (path === '/v1/models') return Response.json({ data: [{ id: 'selected' }] });
    if (path === '/api/show') return Response.json({ capabilities: ['completion', 'tools'], ...(remote ? { remote_host: 'https://example.org' } : {}) });
    posts.push(path); return Response.json({ choices: [{ message: { content: 'unexpected' } }] });
  }) as typeof fetch, { retryDelayMs: 0 });
  await registry.discoverForPrivacy('local-only');
  remote = true;
  await assert.rejects(registry.chat('local-only', messages), /OLLAMA_REMOTE_MODEL_DENIED/u);
  await assert.rejects(registry.chatWithTools('local-only', messages, [tool]), /OLLAMA_REMOTE_MODEL_DENIED/u);
  assert.deepEqual(posts, []);
});

test('operator-declared models are verified before other entries in a large Ollama catalog', async () => {
  const ids = Array.from({ length: 40 }, (_, i) => `model-${i}`);
  const registry = new ModelRegistry([{ id: 'ollama', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1',
    modelCapabilities: { 'model-39': { capabilities: ['chat', 'tools'] } } }], (async input =>
    String(input).endsWith('/models') ? Response.json({ data: ids.map(id => ({ id })) })
      : Response.json({ capabilities: ['completion', 'tools'] })) as typeof fetch);
  const probe = await registry.discoverForPrivacy('local-only');
  assert.equal(probe[0]?.models.length, 32);
  assert.equal((await registry.select('local-only', 'model-39', 'ollama', 'tools')).model.id, 'model-39');
});
