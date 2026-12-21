import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { codexAppServerStatusSchema, codexEngineStatusSchema, codexOpenApiPaths } from '../src/codex-api-contracts.js';
import type { CodexAppServerStatus } from '../src/codex-app-server.js';
import { Store } from '../src/storage.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';

test('Codex status schemas accept only bounded, discriminated metadata', () => {
  assert.equal(Value.Check(codexEngineStatusSchema, { available: true }), true);
  assert.equal(Value.Check(codexEngineStatusSchema, { available: false, reason: 'CODEX_MCP_ISOLATION_UNVERIFIED' }), true);
  assert.equal(Value.Check(codexEngineStatusSchema, { available: false }), false);
  assert.equal(Value.Check(codexEngineStatusSchema, { available: true, reason: 'unexpected' }), false);
  const base = { transport: 'stdio', inferenceStarted: false };
  assert.equal(Value.Check(codexAppServerStatusSchema, { ...base, available: true, version: '0.174.0-alpha.17' }), true);
  assert.equal(Value.Check(codexAppServerStatusSchema, { ...base, available: true }), true);
  for (const reason of ['CODEX_NOT_FOUND', 'INITIALIZE_TIMEOUT', 'INITIALIZE_FAILED', 'PROTOCOL_INVALID', 'CANCELLED']) {
    assert.equal(Value.Check(codexAppServerStatusSchema, { ...base, available: false, reason }), true);
  }
  for (const status of [
    { ...base, available: true, version: 'private/path' }, { ...base, available: true, version: 'x'.repeat(65) },
    { ...base, available: true, inferenceStarted: true }, { ...base, available: true, token: 'secret' },
    { ...base, available: false, reason: 'UNKNOWN' }, { ...base, available: false }
  ]) assert.equal(Value.Check(codexAppServerStatusSchema, status), false);
});

test('authenticated Codex endpoints validate probe output and suppress internal errors', async () => {
  const store = new Store(':memory:');
  const token = 'codex-contract-auth-token-'.repeat(3);
  let result: unknown = { available: true, version: '0.174.0', transport: 'stdio', inferenceStarted: false };
  let calls = 0;
  const app = createApi(store, token, undefined, undefined, undefined, async () => {
    calls++;
    if (result instanceof Error) throw result;
    return result as CodexAppServerStatus;
  });
  const headers = { authorization: `Bearer ${token}` };
  try {
    for (const [path, method] of [['/v1/system/codex-engine/status', 'GET'], ['/v1/system/codex-app-server/probe', 'POST']]) {
      assert.equal((await app.request(path!, { method })).status, 401);
      assert.equal((await app.request(path!, { method, headers: { authorization: 'Bearer incorrect' } })).status, 401);
    }
    assert.equal(calls, 0);
    const engine = await app.request('/v1/system/codex-engine/status', { headers });
    assert.equal(engine.status, 200);
    assert.equal(engine.headers.get('cache-control'), 'no-store');
    assert.ok(Value.Check(codexEngineStatusSchema, await engine.json()));
    const probe = () => app.request('/v1/system/codex-app-server/probe', { method: 'POST', headers });
    const success = await probe();
    assert.equal(success.status, 200);
    assert.equal(success.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await success.json(), result);
    result = { available: false, reason: 'INITIALIZE_TIMEOUT', transport: 'stdio', inferenceStarted: false };
    const timeout = await probe();
    assert.ok(Value.Check(codexAppServerStatusSchema, await timeout.json()));
    result = { available: true, transport: 'stdio', inferenceStarted: false, secret: 'private' };
    const invalid = await probe();
    assert.equal(invalid.status, 502);
    assert.deepEqual(await invalid.json(), { error: 'CODEX_PROBE_CONTRACT_INVALID' });
    result = new Error('private diagnostic');
    const failed = await probe();
    assert.equal(failed.status, 502);
    assert.deepEqual(await failed.json(), { error: 'CODEX_PROBE_FAILED' });
    assert.equal(calls, 4);
  } finally { app.dispose(); store.close(); }
});

test('published Codex operations use the same response schemas and bearer authentication', () => {
  const doc = generateGatewayOpenApi();
  assert.deepEqual(doc.security, [{ bearerAuth: [] }]);
  for (const [path, definition] of Object.entries(codexOpenApiPaths)) {
    assert.deepEqual(doc.paths[path as keyof typeof doc.paths], definition);
  }
});
