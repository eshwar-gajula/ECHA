import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelRegistry, providersFromEnvironment } from '../src/models.js';

test('gateway capability declarations enable precise routing without weakening local-only privacy', async () => {
  const declaration = JSON.stringify({ 'gateway-model': {
    capabilities: ['chat', 'tools', 'structured-output', 'reasoning-effort'], reasoningEfforts: ['low', 'high']
  } });
  const configs = providersFromEnvironment({
    ECHA_OLLAMA_URL: 'http://127.0.0.1:11434/v1',
    ECHA_OMNIROUTE_KEY: 'fixture', ECHA_FREELLMAPI_KEY: 'fixture',
    ECHA_OMNIROUTE_MODEL_CAPABILITIES: declaration,
    ECHA_FREELLMAPI_MODEL_CAPABILITIES: declaration
  });
  const calls: string[] = [];
  const registry = new ModelRegistry(configs, (async input => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'gateway-model' }] });
    throw new Error('Unexpected inference');
  }) as typeof fetch);
  await assert.rejects(registry.select('local-only', 'gateway-model', 'omniroute', 'tools'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/u);
  assert.ok(calls.every(url => !url.includes('20128') && !url.includes('3001')));
  for (const provider of ['omniroute', 'freellmapi']) {
    const { model } = await registry.select('cloud-assisted', 'gateway-model', provider, ['tools', 'structured-output'], undefined, 'high');
    assert.equal(model.capabilitySource, 'operator-declared');
    assert.deepEqual(model.reasoningEfforts, ['low', 'high']);
    await assert.rejects(registry.select('cloud-assisted', 'gateway-model', provider, 'chat', undefined, 'max'), /REASONING_EFFORT_UNAVAILABLE/u);
  }
});

test('invalid gateway declarations grant no additional capabilities', async () => {
  const configs = providersFromEnvironment({ ECHA_FREELLMAPI_KEY: 'fixture', ECHA_OMNIROUTE_MODEL_CAPABILITIES: '{',
    ECHA_FREELLMAPI_MODEL_CAPABILITIES: JSON.stringify({ model: { capabilities: ['chat', 'unrecognized'] } }) });
  assert.deepEqual(configs.find(config => config.id === 'omniroute')?.modelCapabilities, {});
  assert.deepEqual(configs.find(config => config.id === 'freellmapi')?.modelCapabilities, {});
  const registry = new ModelRegistry(configs.filter(config => config.id === 'freellmapi'), (async () =>
    Response.json({ data: [{ id: 'model' }] })) as typeof fetch);
  await assert.rejects(registry.select('cloud-assisted', 'model', 'freellmapi', 'tools'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/u);
});
