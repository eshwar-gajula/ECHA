import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { LocalDiagnostics } from '../src/local-diagnostics.js';
import { diagnosticSnapshotSchema, diagnosticTaskSchema, diagnosticTraceSchema } from '../src/privacy-contracts.js';
import { Store } from '../src/storage.js';

test('nested and concurrent spans retain distinct parentage and start times through API exports', async () => {
  const store = new Store(':memory:'), diagnostics = new LocalDiagnostics();
  const token = randomBytes(32).toString('hex');
  const api = createApi(store, token, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, diagnostics);
  diagnostics.setEnabled(true);
  try {
    const project = store.createProject('Private project'), task = store.createTask(project.id, 'Private objective');
    await diagnostics.withTaskTrace(project.id, task.id, () => diagnostics.span('task.run', async () => {
      await Promise.all([
        diagnostics.span('tool.execute', async () => diagnostics.span('model.chat', async () => 'private result')),
        diagnostics.span('provider.discover', async () => 'private provider')
      ]);
      // Switching tasks must not inherit the original task's span parent.
      await diagnostics.withTaskTrace(project.id, 'other-task', () => diagnostics.span('task.verify', async () => 1));
    }));
    const headers = { authorization: `Bearer ${token}` };
    const snapshotResponse = await api.request('/v1/system/diagnostics', { headers });
    assert.equal(snapshotResponse.status, 200);
    const snapshot = await snapshotResponse.json();
    assert.equal(Value.Check(diagnosticSnapshotSchema, snapshot), true);
    const taskResponse = await api.request(`/v1/projects/${project.id}/tasks/${task.id}/diagnostics`, { headers });
    const exported = await taskResponse.json() as ReturnType<LocalDiagnostics['exportTask']>;
    assert.ok(exported); assert.equal(Value.Check(diagnosticTaskSchema, exported), true);
    const byOperation = (operation: string) => exported.events.find(event => event.operation === operation)!;
    const root = byOperation('task.run'), tool = byOperation('tool.execute'), model = byOperation('model.chat'), discover = byOperation('provider.discover');
    assert.ok(root.spanId && tool.spanId && model.spanId && discover.spanId);
    assert.equal(root.parentSpanId, undefined); assert.equal(tool.parentSpanId, root.spanId);
    assert.equal(model.parentSpanId, tool.spanId); assert.equal(discover.parentSpanId, root.spanId);
    assert.notEqual(tool.spanId, discover.spanId);
    assert.ok([root, tool, model, discover].every(event => event.startedAt && Date.parse(event.startedAt) <= Date.parse(event.timestamp)));
    const trace = diagnostics.exportTrace(root.traceId)!;
    assert.equal(Value.Check(diagnosticTraceSchema, trace), true);
    const other = diagnostics.exportTask(project.id, 'other-task')!;
    assert.equal(other.events[0]?.parentSpanId, undefined);
    assert.doesNotMatch(JSON.stringify(snapshot), /Private project|Private objective|private result|private provider|other-task/u);
  } finally { await api.dispose(); store.close(); }
});

test('clearing during a span prevents stale completion and parent leakage', async () => {
  const diagnostics = new LocalDiagnostics(); diagnostics.setEnabled(true);
  await diagnostics.span('task.run', async () => {
    diagnostics.clear();
    await diagnostics.span('model.chat', async () => 1);
  });
  const events = diagnostics.snapshot().events;
  assert.equal(events.length, 1); assert.equal(events[0]?.operation, 'model.chat');
  assert.equal(events[0]?.parentSpanId, undefined);
  diagnostics.setEnabled(false); assert.deepEqual(diagnostics.snapshot().events, []);
});
