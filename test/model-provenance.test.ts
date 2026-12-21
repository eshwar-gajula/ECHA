import assert from 'node:assert/strict';
import test from 'node:test';
import { modelProvenance } from '../src/model-provenance.js';
import { ModelRegistry } from '../src/models.js';

test('route provenance excludes URLs, controls and credential-shaped identifiers', () => {
  const base = { id: 'llama:8b', providerId: 'local', kind: 'local' as const };
  assert.deepEqual(modelProvenance(base), { model: 'llama:8b', providerId: 'local', kind: 'local' });
  for (const id of ['https://example.test', 'bad\nname', 'sk-' + 'a'.repeat(40)]) {
    assert.equal(modelProvenance({ ...base, id }), undefined);
    assert.equal(modelProvenance({ ...base, providerId: id }), undefined);
  }
});

test('chat and streaming report the successful fallback route only', async () => {
  const registry = new ModelRegistry([
    { id: 'first', kind: 'local', baseUrl: 'http://127.0.0.1:11111/v1' },
    { id: 'second', kind: 'local', baseUrl: 'http://127.0.0.1:22222/v1' }
  ], (async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: 'test-model', capabilities: ['chat'] }] });
    if (url.port === '11111') return new Response(null, { status: 503 });
    if (JSON.parse(String(init?.body)).stream) return new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    return Response.json({ choices: [{ message: { content: 'answer' } }] });
  }) as typeof fetch, { retryDelayMs: 0 });
  const routes: unknown[] = [];
  try {
    await registry.chat('local-only', [{ role: 'user', content: 'question' }], undefined, undefined, undefined, undefined, undefined, undefined, route => routes.push(route));
    const stream = await registry.streamChat('local-only', [{ role: 'user', content: 'question' }], undefined, undefined, undefined, undefined, undefined, route => routes.push(route));
    await stream.text();
    assert.deepEqual(routes, Array(2).fill({ providerId: 'second', model: 'test-model', kind: 'local' }));
  } finally { registry.dispose(); }
});
