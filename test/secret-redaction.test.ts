import assert from 'node:assert/strict';
import { test } from 'node:test';
import { redactJsonSecrets, redactSecrets } from '../src/secret-redaction.js';
import { ToolRegistry } from '../src/tools.js';
import { Store } from '../src/storage.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';

const key = 'sk-' + 'a'.repeat(32);
const bearer = 'Bearer ' + 'b'.repeat(32);

test('redaction covers credential formats and nested sensitive fields', () => {
  const text = 'key=' + key + ' ' + bearer + ' password="fixture-password" ' +
    '-----BEGIN PRIVATE KEY-----\nprivate material\n-----END PRIVATE KEY-----';
  const safe = redactSecrets(text);
  for (const secret of [key, 'b'.repeat(32), 'fixture-password', 'private material']) assert.ok(!safe.includes(secret));
  assert.deepEqual(redactJsonSecrets({ nested: [{ authorization: bearer, value: key }], count: 3 }),
    { nested: [{ authorization: '[REDACTED]', value: '[REDACTED]' }], count: 3 });
  assert.equal(redactSecrets('ordinary source text'), 'ordinary source text');
});

test('tool results and failures redact credentials before journaling and return', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Secret fixture');
    const task = store.createTask(project.id, 'Check a tool');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const tools = new ToolRegistry(store);
    tools.register({ id: 'fixture.result', scope: 'fixture.read', sideEffect: false,
      validate: (x): x is object => !!x && typeof x === 'object',
      run: async () => ({ token: key, message: bearer }) });
    tools.register({ id: 'fixture.error', scope: 'fixture.read', sideEffect: false,
      validate: (x): x is object => !!x && typeof x === 'object',
      run: async () => { throw new Error('Provider failed: ' + bearer); } });
    const grant = { projectId: project.id, scopes: ['fixture.read'], expiresAt: new Date(Date.now() + 60000).toISOString() };
    const signal = new AbortController().signal;
    assert.deepEqual(await tools.invoke(project.id, task.id, 'fixture.result', {}, 'result', grant, signal),
      { token: '[REDACTED]', message: '[REDACTED]' });
    await assert.rejects(tools.invoke(project.id, task.id, 'fixture.error', {}, 'error', grant, signal), /TOOL_FAILURE_REDACTED/);
    const journal = JSON.stringify(store.getToolEffect(task.id, 'result')) + JSON.stringify(store.getToolEffect(task.id, 'error'));
    assert.ok(!journal.includes(key) && !journal.includes('b'.repeat(32)));
  } finally { store.close(); }
});

test('blocked model responses do not persist recognizable credentials in task evidence', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Blocked response');
    const task = store.createTask(project.id, 'Report a blocker');
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => String(input).endsWith('/models')
        ? Response.json({ data: [{ id: 'fixture', capabilities: ['chat', 'tools'] }] })
        : Response.json({ choices: [{ message: { content: 'Cannot continue. ' + bearer } }] })) as typeof fetch);
    const result = await new Harness(store, registry).runNext(project.id, { privacy: 'local-only', taskId: task.id }, () => {});
    assert.equal(result?.state, 'blocked');
    assert.ok(!JSON.stringify(result).includes('b'.repeat(32)));
    assert.ok(!JSON.stringify(store.events(project.id)).includes('b'.repeat(32)));
  } finally { store.close(); }
});
