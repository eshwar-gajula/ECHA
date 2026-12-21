import assert from 'node:assert/strict';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { LocalDiagnostics } from '../src/local-diagnostics.js';
import { Store } from '../src/storage.js';
import { Value } from 'typebox/value';
import { diagnosticTraceSchema } from '../src/privacy-contracts.js';

test('trace exports require owner authentication and opt-in, with no-store on every response', async () => {
  const store = new Store(':memory:');
  const diagnostics = new LocalDiagnostics(2);
  const token = 'trace-api-test-token-01234567890123456789';
  const app = createApi(store, token, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, diagnostics);
  const headers = { authorization: `Bearer ${token}` };
  const path = '/v1/system/diagnostics/traces/';
  const request = async (id: string, authorized = true) => {
    const response = await app.request(path + id, authorized ? { headers } : {});
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    return response;
  };
  const unknown = '00000000-0000-4000-8000-000000000000';
  try {
    assert.equal((await request(unknown, false)).status, 401);
    const disabled = await request(unknown);
    assert.equal(disabled.status, 404);
    const missing = await disabled.json();
    diagnostics.setEnabled(true);
    const trace = diagnostics.createTrace();
    diagnostics.record(trace, { operation: 'task.run', outcome: 'ok', durationMs: 10, inputTokens: 3 });
    const id = diagnostics.snapshot().events[0]!.traceId;
    diagnostics.record(diagnostics.createTrace(), { operation: 'model.chat', outcome: 'failed', durationMs: 20 });
    assert.equal((await request(id, false)).status, 401);
    const response = await request(id);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(Value.Check(diagnosticTraceSchema, result), true);
    assert.equal(Value.Check(diagnosticTraceSchema, { ...result, traceId: 'invalid' }), false);
    assert.equal(result.traceId, id);
    assert.equal(result.events.length, 1);
    assert.equal(result.events[0].operation, 'task.run');
    assert.deepEqual(result.statistics.map((entry: { operation: string }) => entry.operation), ['task.run']);
    for (const absent of [unknown, 'not-a-uuid', 'private-value']) {
      const rejected = await request(absent);
      assert.equal(rejected.status, 404);
      assert.deepEqual(await rejected.json(), missing);
    }
    diagnostics.setEnabled(false);
    const cleared = await request(id);
    assert.equal(cleared.status, 404);
    assert.deepEqual(await cleared.json(), missing);
  } finally { app.dispose(); store.close(); }
});
