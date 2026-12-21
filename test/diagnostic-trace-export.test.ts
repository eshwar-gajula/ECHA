import assert from 'node:assert/strict';
import test from 'node:test';
import { LocalDiagnostics } from '../src/local-diagnostics.js';

test('trace export isolates concurrent work and returns detached safe records', async () => {
  const diagnostics = new LocalDiagnostics();
  diagnostics.setEnabled(true);
  const work = (failed: boolean) => diagnostics.withTrace(async () => {
    const finish = diagnostics.startSpan('task.run');
    await diagnostics.span('model.chat', async () => { await Promise.resolve(); if (failed) throw new Error('private prompt'); }).catch(() => {});
    finish(failed ? 'failed' : 'ok', { inputTokens: 7 });
  });
  await Promise.all([work(false), work(true)]);
  const snapshot = diagnostics.snapshot();
  const ids = [...new Set(snapshot.events.map(event => event.traceId))];
  assert.equal(ids.length, 2);
  const exported = diagnostics.exportTrace(ids[0]!)!;
  assert.equal(exported.possiblyIncomplete, false);
  assert.equal(exported.events.length, 2);
  assert.ok(exported.events.every(event => event.traceId === ids[0]));
  assert.deepEqual(exported.statistics.map(stat => stat.operation), ['task.run', 'model.chat']);
  assert.doesNotMatch(JSON.stringify(exported), /private prompt/u);
  exported.events[0]!.operation = 'tool.execute';
  exported.statistics[0]!.outcomes.ok = 999;
  assert.notEqual(diagnostics.exportTrace(ids[0]!)!.events[0]!.operation, 'tool.execute');
  assert.notEqual(diagnostics.exportTrace(ids[0]!)!.statistics[0]!.outcomes.ok, 999);
});

test('trace exports fail closed after clearing and flag possible eviction', () => {
  const diagnostics = new LocalDiagnostics(2);
  diagnostics.setEnabled(true);
  const trace = diagnostics.createTrace();
  diagnostics.record(trace, { operation: 'task.run', outcome: 'ok', durationMs: 1 });
  const id = diagnostics.snapshot().events[0]!.traceId;
  diagnostics.record(trace, { operation: 'model.chat', outcome: 'ok', durationMs: 2 });
  diagnostics.record(diagnostics.createTrace(), { operation: 'tool.execute', outcome: 'ok', durationMs: 3 });
  const exported = diagnostics.exportTrace(id)!;
  assert.equal(exported.possiblyIncomplete, true);
  assert.equal(exported.events.length, 1);
  assert.equal(diagnostics.exportTrace('private prompt'), undefined);
  diagnostics.clear();
  assert.equal(diagnostics.exportTrace(id), undefined);
  diagnostics.setEnabled(false);
  assert.equal(diagnostics.exportTrace(id), undefined);
});
