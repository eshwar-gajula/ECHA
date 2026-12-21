import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LocalDiagnostics } from '../src/local-diagnostics.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

test('task export correlates separate runs with project scope and no raw identifiers', async () => {
  const diagnostics = new LocalDiagnostics(20); diagnostics.setEnabled(true);
  const work = (project: string, task: string) => diagnostics.withTaskTrace(project, task, () =>
    diagnostics.span('task.run', async () => diagnostics.span('tool.execute', async () => 42)));
  await Promise.all([work('private-project', 'private-task'), work('private-project', 'private-task'), work('other-project', 'private-task')]);
  const exported = diagnostics.exportTask('private-project', 'private-task')!;
  assert.equal(exported.events.length, 4);
  assert.equal(new Set(exported.events.map(event => event.traceId)).size, 2);
  assert.equal(exported.statistics.find(item => item.operation === 'task.run')?.count, 2);
  const other = diagnostics.exportTask('other-project', 'private-task')!;
  assert.notEqual(exported.taskReference, other.taskReference);
  assert.equal(other.events.length, 2);
  assert.equal(diagnostics.exportTask('private-project', 'different-task'), undefined);
  assert.doesNotMatch(JSON.stringify(exported), /private-project|private-task|other-project/);
  exported.events[0]!.durationMs = 999999;
  assert.notEqual(diagnostics.exportTask('private-project', 'private-task')!.events[0]!.durationMs, 999999);
  const restarted = new LocalDiagnostics(); restarted.setEnabled(true);
  assert.equal(restarted.exportTask('private-project', 'private-task'), undefined);
  await restarted.withTaskTrace('private-project', 'private-task', () => restarted.span('task.run', async () => 1));
  assert.notEqual(restarted.exportTask('private-project', 'private-task')!.taskReference, exported.taskReference);
  diagnostics.clear();
  assert.equal(diagnostics.exportTask('private-project', 'private-task'), undefined);
  await work('private-project', 'private-task');
  assert.notEqual(diagnostics.exportTask('private-project', 'private-task')!.taskReference, exported.taskReference);
});

test('task trace scope switches for nested tasks and reports eviction conservatively', async () => {
  const diagnostics = new LocalDiagnostics(2); diagnostics.setEnabled(true);
  await diagnostics.withTaskTrace('project', 'parent', async () => {
    await diagnostics.span('task.run', async () => 1);
    await diagnostics.withTaskTrace('project', 'child', () => diagnostics.span('tool.execute', async () => 1));
    await diagnostics.span('task.verify', async () => 1);
  });
  const parent = diagnostics.exportTask('project', 'parent')!, child = diagnostics.exportTask('project', 'child')!;
  assert.deepEqual(parent.events.map(event => event.operation), ['task.verify']);
  assert.deepEqual(child.events.map(event => event.operation), ['tool.execute']);
  assert.equal(parent.possiblyIncomplete, true);
  assert.notEqual(parent.taskReference, child.taskReference);
  diagnostics.setEnabled(false);
  assert.equal(diagnostics.exportTask('project', 'parent'), undefined);
});

test('explicit harness runs and independent reviews correlate through outer request spans', async () => {
  const store = new Store(':memory:');
  const diagnostics = new LocalDiagnostics(); diagnostics.setEnabled(true);
  try {
    const project = store.createProject('Private project');
    const task = store.createTask(project.id, 'Report a local observation');
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'Observation recorded' })
        } }] } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, undefined, diagnostics);
    const result = await diagnostics.span('task.run', () => harness.runNext(project.id,
      { privacy: 'local-only', taskId: task.id }, () => {}));
    assert.equal(result?.state, 'verifying');
    await diagnostics.span('task.verify', () => harness.verify(project.id, task.id, 'Independent review of observation', []));
    const exported = diagnostics.exportTask(project.id, task.id)!;
    assert.ok(exported.events.some(event => event.operation === 'tool.execute'));
    assert.ok(exported.events.some(event => event.operation === 'task.run'));
    assert.ok(exported.events.some(event => event.operation === 'task.verify'));
    assert.equal(new Set(exported.events.map(event => event.traceId)).size, 2);
    assert.equal(diagnostics.exportTask('different-project', task.id), undefined);
    assert.ok(!JSON.stringify(exported).includes(task.id));
    assert.ok(!JSON.stringify(exported).includes(project.id));
    assert.doesNotMatch(JSON.stringify(exported), /Observation recorded|Independent review/);
  } finally { store.close(); }
});
