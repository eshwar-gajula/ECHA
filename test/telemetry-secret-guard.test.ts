import assert from 'node:assert/strict';
import { test } from 'node:test';
import { serializeSafeTelemetry } from '../src/telemetry-secret-guard.js';
import { Store } from '../src/storage.js';

test('telemetry guard redacts nested values, credentials in keys and sensitive fields', () => {
  const key = 'sk-' + 'a'.repeat(32);
  const input = { command: `run --token=${key}`, nested: [{ password: 'opaque-password', text: `Bearer ${'b'.repeat(32)}` }], [key]: 'value', count: 2 };
  const serialized = serializeSafeTelemetry(input);
  assert.ok(!serialized.includes(key) && !serialized.includes('opaque-password') && !serialized.includes('b'.repeat(32)));
  assert.equal(JSON.parse(serialized).nested[0].password, '[REDACTED]');
  assert.equal(JSON.parse(serialized).count, 2);
  assert.equal(input.nested[0]!.password, 'opaque-password');
  assert.throws(() => serializeSafeTelemetry({ [key]: 1, '[REDACTED]': 2 }), /TELEMETRY_KEY_COLLISION/u);
});

test('telemetry guard bounds payload size and structure without leaking the offending data', () => {
  let nested: unknown = 'private';
  for (let index = 0; index < 70; index++) nested = { nested };
  assert.throws(() => serializeSafeTelemetry(nested), /TELEMETRY_PAYLOAD_LIMIT/u);
  assert.throws(() => serializeSafeTelemetry('x'.repeat(8 * 1024 * 1024 + 1)), /TELEMETRY_PAYLOAD_LIMIT/u);
  assert.throws(() => serializeSafeTelemetry(Array(100_001).fill(0)), /TELEMETRY_PAYLOAD_LIMIT/u);
  const cyclic: { self?: unknown } = {};
  cyclic.self = cyclic;
  assert.throws(() => serializeSafeTelemetry(cyclic), /TELEMETRY_PAYLOAD_LIMIT/u);
});

test('durable activity events redact credentials while preserving ordinary event fields', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Telemetry guard');
    const secret = 'sk-' + 'z'.repeat(32);
    store.recordTerminalRun(project.id, `run --token=${secret}`, { exitCode: 0, signal: null, stdout: '', stderr: '',
      durationMs: 12, timedOut: false, cancelled: false, outputTruncated: false, terminationUncertain: false });
    store.recordMcpToolEvent(project.id, `fixture-${secret}`, 'failed');
    const events = store.events(project.id);
    assert.ok(!JSON.stringify(events).includes(secret));
    const terminal = events.find(event => event.type === 'terminal.completed')!;
    assert.equal((terminal.payload as { outcome: string }).outcome, 'succeeded');
    assert.match((terminal.payload as { command: string }).command, /\[REDACTED\]/u);
    const stored = store.db.prepare('SELECT payload FROM events WHERE scope_id=?').all(project.id);
    assert.ok(!JSON.stringify(stored).includes(secret));
  } finally { store.close(); }
});
