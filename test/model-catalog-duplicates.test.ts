import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelRegistry } from '../src/models.js';

test('ambiguous catalog IDs cannot grant capabilities or consume fallback routes', async () => {
  const posts: string[] = [];
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:1234/v1' }],
    (async (input, init) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [
        { id: 'ambiguous', capabilities: ['chat', 'tools'] },
        { id: 'safe', capabilities: ['chat', 'tools'] },
        { id: 'ambiguous', capabilities: ['chat'] },
        { id: 'ambiguous', remote_host: 'https://example.invalid' }
      ] });
      posts.push((JSON.parse(String(init?.body)) as { model: string }).model);
      return Response.json({ choices: [{ message: { content: 'ok' } }] });
    }) as typeof fetch);
  try {
    const probes = await registry.discoverForPrivacy('local-only');
    assert.deepEqual(probes[0]?.models.map(model => model.id), ['safe']);
    await assert.rejects(registry.select('local-only', 'ambiguous', 'local', 'tools'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/u);
    await registry.chat('local-only', [{ role: 'user', content: 'fixture' }]);
    assert.deepEqual(posts, ['safe']);
  } finally { registry.dispose(); }
});

test('identical duplicate records are also ambiguous while IDs remain provider scoped', async () => {
  const providers = [1, 2].map(port => ({ id: `local-${port}`, kind: 'local' as const, baseUrl: `http://127.0.0.1:${port}/v1` }));
  const registry = new ModelRegistry(providers, (async input => {
    const duplicate = String(input).includes(':1/');
    const entry = { id: 'shared', capabilities: ['chat'] };
    return Response.json({ data: duplicate ? [entry, entry] : [entry] });
  }) as typeof fetch);
  try {
    const probes = await registry.discoverForPrivacy('local-only');
    assert.deepEqual(probes.map(probe => probe.models.map(model => model.id)), [[], ['shared']]);
    assert.equal((await registry.select('local-only', 'shared')).config.id, 'local-2');
  } finally { registry.dispose(); }
});
