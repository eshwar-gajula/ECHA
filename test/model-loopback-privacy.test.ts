import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelRegistry, type ProviderConfig } from '../src/models.js';

const providers: ProviderConfig[] = [
  { id: 'remote-local', kind: 'local', baseUrl: 'https://remote-local.example/v1' },
  { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://cloud.example/v1', apiKey: 'fixture-only' },
  { id: 'loopback', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }
];
const messages = [{ role: 'user', content: 'Private fixture' }];

function fixture(configs = providers) {
  const calls: string[] = [];
  const fetcher = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const id = url.includes('remote-local.example') ? 'remote-model' :
      url.includes('cloud.example') ? 'cloud-model' : 'local-model';
    if (url.endsWith('/models')) return Response.json({ data: [{ id, capabilities: ['chat', 'tools'] }] });
    if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: id }] });
    if (url.endsWith('/api/show')) return Response.json({ capabilities: ['vision'] });
    if (url.endsWith('/chat/completions')) return Response.json({ choices: [{ message: { content: 'ok' } }] });
    throw new Error('Unexpected fixture request');
  }) as typeof fetch;
  return { registry: new ModelRegistry(configs, fetcher), calls };
}

test('local-only discovery, capabilities, selection, chat and tools contact only loopback', async () => {
  const { registry, calls } = fixture();
  try {
    const probes = await registry.discoverForPrivacy('local-only', true);
    assert.deepEqual(probes.map(p => p.providerId), ['loopback']);
    assert.equal(await registry.hasAvailableLocalModel('tools'), true);
    assert.equal((await registry.select('local-only')).model.id, 'local-model');
    await registry.chat('local-only', messages);
    await registry.chatWithTools('local-only', messages, []);
    await assert.rejects(registry.select('local-only', 'remote-model', 'remote-local'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/u);
    await assert.rejects(registry.chat('local-only', messages, 'remote-model', 'remote-local'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/u);
    await assert.rejects(registry.chatWithTools('local-only', messages, [], 'remote-model', 'remote-local'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/u);
    assert.deepEqual([...new Set(calls)], ['http://127.0.0.1:11434/v1/models', 'http://127.0.0.1:11434/v1/chat/completions']);
  } finally { registry.dispose(); }
});

test('cloud-assisted discovery and explicit remote-local selection retain existing behavior', async () => {
  const { registry, calls } = fixture();
  try {
    const probes = await registry.discoverForPrivacy('cloud-assisted', true);
    assert.deepEqual(probes.map(p => p.providerId), ['remote-local', 'cloud', 'loopback']);
    assert.ok(calls.includes('https://remote-local.example/v1/models'));
    assert.ok(calls.includes('https://cloud.example/v1/models'));
    await registry.chat('cloud-assisted', messages, 'remote-model', 'remote-local');
    assert.ok(calls.includes('https://remote-local.example/v1/chat/completions'));
    calls.length = 0;
    await registry.chat('local-only', messages);
    assert.ok(calls.every(url => url.startsWith('http://127.0.0.1:11434/')), 'cached remote catalogs cannot leak into local-only routing');
    await assert.rejects(registry.select('local-only', 'remote-model', 'remote-local'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/u);
  } finally { registry.dispose(); }
});

test('local-only fails closed without loopback and vision discovery never probes remote hosts', async () => {
  const { registry, calls } = fixture(providers.slice(0, 2));
  try {
    assert.deepEqual(await registry.discoverForPrivacy('local-only', true), []);
    assert.equal(await registry.hasAvailableLocalModel('tools'), false);
    assert.deepEqual(await registry.discoverLocalVisionModels(true), []);
    assert.equal(await registry.selectLocalVisionModel('remote-model', 'remote-local'), undefined);
    await assert.rejects(registry.chat('local-only', messages), /NO_AVAILABLE_MODEL/u);
    await assert.rejects(registry.chatWithTools('local-only', messages, []), /NO_AVAILABLE_MODEL/u);
    assert.deepEqual(calls, []);
  } finally { registry.dispose(); }
});
