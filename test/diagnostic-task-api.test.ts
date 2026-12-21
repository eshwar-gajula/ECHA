import { randomBytes as fixtureRandomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { LocalDiagnostics } from '../src/local-diagnostics.js';
import { diagnosticTaskSchema } from '../src/privacy-contracts.js';
import { Store } from '../src/storage.js';

test('task diagnostic exports require authentication and matching project membership', async () => {
  const store = new Store(':memory:');
  const diagnostics = new LocalDiagnostics();
  const token = fixtureRandomBytes(32).toString('hex');
  const app = createApi(store, token, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, diagnostics);
  const headers = { authorization: `Bearer ${token}` };
  const project = store.createProject('First');
  const other = store.createProject('Second');
  const task = store.createTask(project.id, 'Private objective');
  const path = (projectId: string, taskId: string) => `/v1/projects/${projectId}/tasks/${taskId}/diagnostics`;
  const request = async (projectId: string, taskId: string, authorized = true) => {
    const response = await app.request(path(projectId, taskId), authorized ? { headers } : {});
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    return response;
  };
  try {
    assert.equal((await request(project.id, task.id, false)).status, 401);
    const missing = await request(project.id, task.id);
    assert.equal(missing.status, 404);
    const missingBody = await missing.json();
    diagnostics.setEnabled(true);
    await diagnostics.withTaskTrace(project.id, task.id, () => diagnostics.span('task.run', async () => 'private content'));
    await diagnostics.withTaskTrace(other.id, task.id, () => diagnostics.span('task.verify', async () => 1));
    assert.equal((await request(project.id, task.id, false)).status, 401);
    const found = await request(project.id, task.id);
    assert.equal(found.status, 200);
    const body = await found.json();
    assert.equal(Value.Check(diagnosticTaskSchema, body), true);
    assert.deepEqual(body.events.map((event: { operation: string }) => event.operation), ['task.run']);
    assert.doesNotMatch(JSON.stringify(body), new RegExp(`${project.id}|${task.id}|Private objective|private content`));
    for (const [projectId, taskId] of [[other.id, task.id], [project.id, 'unknown'], ['x'.repeat(129), task.id]]) {
      const absent = await request(projectId!, taskId!);
      assert.equal(absent.status, 404);
      assert.deepEqual(await absent.json(), missingBody);
    }
    diagnostics.clear();
    assert.equal((await request(project.id, task.id)).status, 404);
  } finally { await app.dispose(); store.close(); }
});
