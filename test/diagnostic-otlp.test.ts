import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { createApi } from '../src/api.js';
import { BrowserDownloadVault } from '../src/browser-download.js';
import { diagnosticOtlp } from '../src/diagnostic-otlp.js';
import { LocalDiagnostics } from '../src/local-diagnostics.js';
import { Store } from '../src/storage.js';

test('exports retained nested spans as OTLP JSON with stable trace and parent IDs', async () => {
  const diagnostics = new LocalDiagnostics();
  diagnostics.setEnabled(true);
  await diagnostics.withTrace(() => diagnostics.span('task.run', async () => {
    await diagnostics.span('tool.execute', async () => 42);
  }));
  const snapshot = diagnostics.snapshot();
  const result = diagnosticOtlp(snapshot);
  const spans = result.resourceSpans[0]!.scopeSpans[0]!.spans;
  assert.equal(spans.length, 2);
  const child = spans.find(span => span.name === 'tool.execute')!;
  const parent = spans.find(span => span.name === 'task.run')!;
  assert.match(child.traceId, /^[0-9a-f]{32}$/u);
  assert.match(child.spanId, /^[0-9a-f]{16}$/u);
  assert.equal(child.traceId, parent.traceId);
  assert.equal(child.parentSpanId, parent.spanId);
  assert.equal(parent.parentSpanId, undefined);
  assert.ok(BigInt(child.endTimeUnixNano) >= BigInt(child.startTimeUnixNano));
  assert.deepEqual(diagnosticOtlp(snapshot), result);
});

test('exports only allowlisted data and rejects invalid or disabled snapshots', () => {
  const diagnostics = new LocalDiagnostics();
  assert.throws(() => diagnosticOtlp(diagnostics.snapshot()), /UNAVAILABLE/u);
  diagnostics.setEnabled(true);
  const trace = diagnostics.createTrace();
  diagnostics.record(trace, { operation: 'model.chat', outcome: 'failed', durationMs: 25, inputTokens: 4 });
  const snapshot = diagnostics.snapshot();
  Object.assign(snapshot.events[0]!, { prompt: 'private text', path: 'private path' });
  const result = diagnosticOtlp(snapshot);
  assert.doesNotMatch(JSON.stringify(result), /private text|private path/u);
  const span = result.resourceSpans[0]!.scopeSpans[0]!.spans[0]!;
  assert.equal(span.status.code, 2);
  assert.ok(span.attributes.some(attribute => attribute.key === 'gen_ai.usage.input_tokens' && 'intValue' in attribute.value));
  assert.throws(() => diagnosticOtlp({ ...snapshot, events: [{ ...snapshot.events[0]!, traceId: 'untrusted' }] }), /INVALID_DIAGNOSTIC_EVENT/u);
  assert.throws(() => diagnosticOtlp({ ...snapshot, events: [{ ...snapshot.events[0]!, durationMs: -1 }] }), /INVALID_DIAGNOSTIC_EVENT/u);
});

test('local OTLP endpoint requires authentication and opt-in collection', async () => {
  const store = new Store(':memory:'), diagnostics = new LocalDiagnostics(), token = randomBytes(32).toString('hex');
  const app = createApi(store, token, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, new BrowserDownloadVault(), diagnostics);
  const path = '/v1/system/diagnostics/otlp', headers = { authorization: `Bearer ${token}` };
  try {
    assert.equal((await app.request(path)).status, 401);
    assert.equal((await app.request(path, { headers })).status, 404);
    diagnostics.setEnabled(true);
    diagnostics.record(diagnostics.createTrace(), { operation: 'tool.execute', outcome: 'ok', durationMs: 4 });
    const response = await app.request(path, { headers });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/u);
    const data = await response.json() as ReturnType<typeof diagnosticOtlp>;
    assert.equal(data.resourceSpans[0]?.scopeSpans[0]?.spans[0]?.name, 'tool.execute');
    diagnostics.setEnabled(false);
    assert.equal((await app.request(path, { headers })).status, 404);
  } finally { await app.dispose(); store.close(); }
});
