import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanupOwnedTestContainer, IsolatedRunnerCleanupError } from '../src/workspace-isolated-tests.js';
import { Store } from '../src/storage.js';

const name = 'echa-test-12345678-1234-1234-1234-123456789abc';
const id = 'a'.repeat(64);

test('uncertain cleanup records only a validated reference in the owning project', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('owner'), other = store.createProject('other');
    const task = store.createTask(project.id, 'test');
    assert.throws(() => store.recordIsolatedCleanupUncertain(other.id, task.id, name));
    assert.throws(() => store.recordIsolatedCleanupUncertain(project.id, task.id, 'foreign'));
    store.recordIsolatedCleanupUncertain(project.id, task.id, name);
    const event = store.events(project.id).find(item => item.type === 'workspace.cleanup-uncertain');
    assert.deepEqual(event?.payload, { taskId: task.id, containerName: name });
  } finally { store.close(); }
});

test('cleanup removes only the inspected immutable container ID with matching ownership', async () => {
  const calls: string[][] = [];
  const result = await cleanupOwnedTestContainer(name, true, async args => {
    calls.push(args);
    return args[0] === 'inspect' ? { code: 0, output: id + ' ' + name } : { code: 0, output: id };
  });
  assert.equal(result, 'removed');
  assert.deepEqual(calls[1], ['rm', '-f', id]);
  assert.equal(calls[0]?.at(-1), name);
});

test('cleanup never removes a foreign, malformed or unverified container', async () => {
  for (const output of [id + ' foreign', 'invalid ' + name, id + ' ' + name + ' extra']) {
    let calls = 0;
    assert.equal(await cleanupOwnedTestContainer(name, true, async () => {
      calls++; return { code: 0, output };
    }), 'uncertain');
    assert.equal(calls, 1);
  }
  let calls = 0;
  assert.equal(await cleanupOwnedTestContainer('--all', true, async () => {
    calls++; return { code: 0, output: '' };
  }), 'uncertain');
  assert.equal(calls, 0);
});

test('cleanup distinguishes confirmed absence from interrupted create and reports removal failure', async () => {
  const absent = async () => ({ code: 1, output: 'Error: No such object: ' + name });
  assert.equal(await cleanupOwnedTestContainer(name, true, absent), 'absent');
  assert.equal(await cleanupOwnedTestContainer(name, false, absent), 'uncertain');
  assert.equal(await cleanupOwnedTestContainer(name, true, async args => args[0] === 'inspect'
    ? { code: 0, output: id + ' ' + name } : { code: 1, output: '' }), 'uncertain');
  assert.equal(await cleanupOwnedTestContainer(name, true, async () => { throw new Error('offline'); }), 'uncertain');
  const original = new Error('cancelled');
  const error = new IsolatedRunnerCleanupError(original, name);
  assert.equal(error.cause, original);
  assert.equal(error.containerName, name);
});
