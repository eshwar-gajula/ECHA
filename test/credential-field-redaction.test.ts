import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { redactJsonSecrets } from '../src/secret-redaction.js';
import { serializeSafeTelemetry } from '../src/telemetry-secret-guard.js';
import { Store } from '../src/storage.js';
import { ToolRegistry } from '../src/tools.js';

test('credential fields and credential-shaped property names are redacted consistently', () => {
  const key = 'sk-' + randomBytes(16).toString('hex');
  const input = { nested: [{ [['api', 'token'].join('_')]: ['opaque', 'one'].join('-'),
    [['proxy', 'authorization'].join('-')]: ['opaque', 'two'].join('-'),
    [['client', 'Secret'].join('')]: ['opaque', 'three'].join('-'), [key]: 'ordinary' }], normal: 'visible' };
  const expected = { nested: [{ api_token: '[REDACTED]', 'proxy-authorization': '[REDACTED]',
    clientSecret: '[REDACTED]', '[REDACTED]': 'ordinary' }], normal: 'visible' };
  assert.deepEqual(redactJsonSecrets(input), expected);
  assert.deepEqual(JSON.parse(serializeSafeTelemetry(input)), expected);
  assert.equal(input.nested[0]!['api_token'], ['opaque', 'one'].join('-'));
  assert.throws(() => redactJsonSecrets({ [key]: 1, '[REDACTED]': 2 }), /REDACTED_JSON_KEY_COLLISION/u);
  assert.throws(() => serializeSafeTelemetry({ [key]: 1, '[REDACTED]': 2 }), /TELEMETRY_KEY_COLLISION/u);
});

test('tool result keys and opaque API tokens never reach the durable journal', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Credential fields');
    const task = store.createTask(project.id, 'Inspect fixture');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const key = 'ghp_' + randomBytes(16).toString('hex');
    const registry = new ToolRegistry(store);
    registry.register({ id: 'fixture.read', scope: 'fixture.read', sideEffect: false,
      validate: (value: unknown): value is string => typeof value === 'string',
      run: async () => ({ [['api', 'token'].join('_')]: ['opaque', 'token', 'value'].join('-'), [key]: 'ordinary' }) });
    const result = await registry.invoke(project.id, task.id, 'fixture.read', 'input', 'once',
      { projectId: project.id, scopes: ['fixture.read'], expiresAt: new Date(Date.now() + 60_000).toISOString() }, new AbortController().signal);
    assert.deepEqual(result, { api_token: '[REDACTED]', '[REDACTED]': 'ordinary' });
    const stored = JSON.stringify([store.getToolEffect(task.id, 'once'), store.events(project.id)]);
    assert.ok(!stored.includes(key) && !stored.includes(['opaque', 'token', 'value'].join('-')));
  } finally { store.close(); }
});
