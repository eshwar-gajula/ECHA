import assert from 'node:assert/strict';
import test from 'node:test';
import { LocalDiagnostics } from '../src/local-diagnostics.js';
import { Store } from '../src/storage.js';
import { ToolRegistry } from '../src/tools.js';

const sample = { operation: 'model.chat', outcome: 'ok', durationMs: 12 } as const;

test('collection is disabled by default and handles are invalidated on changes', () => {
  const diagnostics = new LocalDiagnostics(2);
  const old = diagnostics.createTrace();
  assert.equal(diagnostics.record(old, sample), false);
  assert.deepEqual(diagnostics.snapshot().events, []);
  diagnostics.setEnabled(true);
  assert.equal(diagnostics.record(old, sample), false);
  const trace = diagnostics.createTrace();
  assert.equal(diagnostics.record(trace, sample), true);
  diagnostics.setEnabled(true);
  assert.equal(diagnostics.snapshot().events.length, 1);
  diagnostics.setEnabled(false);
  assert.equal(diagnostics.snapshot().events.length, 0);
  diagnostics.setEnabled(true);
  assert.equal(diagnostics.record(trace, sample), false);
});

test('records only fixed fields and generates its own trace IDs', () => {
  const diagnostics = new LocalDiagnostics();
  diagnostics.setEnabled(true);
  const trace = diagnostics.createTrace();
  const input = { ...sample, prompt: 'private text', path: 'C:\\Users\\private', token: 'secret', traceId: 'attacker' };
  assert.equal(diagnostics.record(trace, input), true);
  assert.equal(diagnostics.record({ traceId: 'attacker' }, input), false);
  const event = diagnostics.snapshot().events[0]!;
  assert.match(event.traceId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(Object.keys(event).sort(), ['timestamp', 'traceId', 'operation', 'outcome', 'durationMs'].sort());
  assert.doesNotMatch(JSON.stringify(diagnostics.snapshot()), /private|secret|attacker/);
});

test('rejects invalid vocabulary and unbounded numeric values', () => {
  const diagnostics = new LocalDiagnostics();
  diagnostics.setEnabled(true);
  const trace = diagnostics.createTrace();
  for (const input of [
    { ...sample, operation: 'private text' }, { ...sample, outcome: 'private text' },
    { ...sample, durationMs: NaN }, { ...sample, durationMs: -1 }, { ...sample, durationMs: Infinity },
    { ...sample, inputTokens: -1 }, { ...sample, outputTokens: 1.5 }, { ...sample, outputTokens: 1_000_000_001 }
  ]) assert.equal(diagnostics.record(trace, input as typeof sample), false);
  assert.equal(diagnostics.snapshot().events.length, 0);
});

test('bounded buffer reports eviction and snapshots cannot mutate stored events', () => {
  assert.throws(() => new LocalDiagnostics(0), RangeError);
  assert.throws(() => new LocalDiagnostics(4097), RangeError);
  const diagnostics = new LocalDiagnostics(2);
  diagnostics.setEnabled(true);
  const trace = diagnostics.createTrace();
  for (const durationMs of [1, 2, 3]) assert.equal(diagnostics.record(trace, { ...sample, durationMs, inputTokens: 4 }), true);
  const snapshot = diagnostics.snapshot();
  assert.equal(snapshot.dropped, 1);
  assert.deepEqual(snapshot.events.map(event => event.durationMs), [2, 3]);
  snapshot.events[0]!.durationMs = 999;
  snapshot.events.pop();
  assert.deepEqual(diagnostics.snapshot().events.map(event => event.durationMs), [2, 3]);
  diagnostics.clear();
  assert.equal(diagnostics.snapshot().dropped, 0);
  assert.equal(diagnostics.record(trace, sample), false);
});

test('async traces isolate concurrent work and preserve nested spans', async () => {
  const diagnostics = new LocalDiagnostics();
  diagnostics.setEnabled(true);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const first = diagnostics.withTrace(() => diagnostics.span('task.run', async () => {
    await gate;
    await diagnostics.span('tool.execute', async () => 42);
  }));
  const second = diagnostics.withTrace(() => diagnostics.span('model.chat', async () => {
    await diagnostics.span('provider.discover', async () => 1);
  }));
  await second;
  release();
  await first;
  const events = diagnostics.snapshot().events;
  const id = (operation: string) => events.find(event => event.operation === operation)!.traceId;
  assert.equal(id('task.run'), id('tool.execute'));
  assert.equal(id('model.chat'), id('provider.discover'));
  assert.notEqual(id('task.run'), id('model.chat'));
});

test('span records cancellation and timeout without error text and propagates errors', async () => {
  const diagnostics = new LocalDiagnostics();
  diagnostics.setEnabled(true);
  const controller = new AbortController();
  controller.abort(new Error('private abort'));
  await assert.rejects(diagnostics.span('tool.execute', async () => { throw controller.signal.reason; }, controller.signal), /private abort/);
  const timeout = Object.assign(new Error('private timeout'), { name: 'TimeoutError' });
  await assert.rejects(diagnostics.span('model.chat', async () => { throw timeout; }), /private timeout/);
  assert.deepEqual(diagnostics.snapshot().events.map(event => event.outcome), ['cancelled', 'timeout']);
  assert.doesNotMatch(JSON.stringify(diagnostics.snapshot()), /private/);
});

test('stream spans finish once and stale or disabled spans cannot repopulate data', async () => {
  const diagnostics = new LocalDiagnostics();
  const disabled = diagnostics.startSpan('model.stream');
  let calls = 0;
  assert.equal(await diagnostics.span('task.run', async () => ++calls), 1);
  diagnostics.setEnabled(true);
  disabled();
  const old = diagnostics.startSpan('model.stream');
  diagnostics.setEnabled(false);
  diagnostics.setEnabled(true);
  old();
  assert.equal(diagnostics.snapshot().events.length, 0);
  const finish = diagnostics.startSpan('model.stream');
  finish('ok', { inputTokens: 10, outputTokens: 20 });
  finish('failed');
  assert.equal(diagnostics.snapshot().events.length, 1);
  assert.equal(diagnostics.snapshot().events[0]!.outputTokens, 20);
});

test('real tool gateway emits correlated diagnostics without tool inputs or outputs', async () => {
  const store = new Store(':memory:');
  const diagnostics = new LocalDiagnostics();
  diagnostics.setEnabled(true);
  try {
    const project = store.createProject('Fixture');
    const task = store.createTask(project.id, 'Fixture task');
    store.transitionTask(project.id, task.id, 0, 'running');
    const tools = new ToolRegistry(store, diagnostics);
    tools.register({ id: 'fixture.read', scope: 'fixture', sideEffect: false,
      validate: (input: unknown): input is string => typeof input === 'string',
      run: async (input: string) => `${input} output` });
    const grant = { projectId: project.id, scopes: ['fixture'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
    await diagnostics.span('task.run', () => tools.invoke(project.id, task.id, 'fixture.read', 'private input', 'once', grant, new AbortController().signal));
    const events = diagnostics.snapshot().events;
    assert.deepEqual(events.map(event => event.operation), ['tool.execute', 'task.run']);
    assert.equal(events[0]!.traceId, events[1]!.traceId);
    assert.doesNotMatch(JSON.stringify(events), /private input|fixture.read|output/);
  } finally { store.close(); }
});

test('statistics describe retained samples with bounded nearest-rank percentiles and no identifiers', () => {
  const diagnostics = new LocalDiagnostics(20);
  diagnostics.setEnabled(true);
  const trace = diagnostics.createTrace();
  diagnostics.record(trace, { operation: 'tool.execute', outcome: 'failed', durationMs: 999 });
  for (let durationMs = 1; durationMs <= 20; durationMs++) {
    diagnostics.record(trace, { operation: 'model.chat', outcome: durationMs === 20 ? 'timeout' : 'ok', durationMs });
  }
  const snapshot = diagnostics.snapshot();
  assert.equal(snapshot.dropped, 1);
  assert.deepEqual(snapshot.statistics, [{ operation: 'model.chat', count: 20,
    outcomes: { ok: 19, failed: 0, cancelled: 0, timeout: 1, blocked: 0 }, latencyMs: { p50: 10, p95: 19 } }]);
  assert.doesNotMatch(JSON.stringify(snapshot.statistics), /traceId|timestamp|inputTokens/);
  snapshot.statistics[0]!.outcomes.ok = 0;
  assert.equal(diagnostics.snapshot().statistics[0]!.outcomes.ok, 19);
  diagnostics.clear();
  assert.deepEqual(diagnostics.snapshot().statistics, []);
});

test('statistics keep operations and outcomes separate at a single sample', () => {
  const diagnostics = new LocalDiagnostics();
  diagnostics.setEnabled(true);
  const trace = diagnostics.createTrace();
  diagnostics.record(trace, { operation: 'task.run', outcome: 'blocked', durationMs: 7 });
  diagnostics.record(trace, { operation: 'tool.execute', outcome: 'cancelled', durationMs: 9 });
  const stats = diagnostics.snapshot().statistics;
  assert.equal(stats.length, 2);
  assert.deepEqual(stats[0]!.latencyMs, { p50: 7, p95: 7 });
  assert.equal(stats[0]!.outcomes.blocked, 1);
  assert.equal(stats[1]!.outcomes.cancelled, 1);
});
