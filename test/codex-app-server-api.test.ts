import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import type { CodexAppServerStatus } from '../src/codex-app-server.js';
import { Store } from '../src/storage.js';

test('Codex connection probe is authenticated and returns only bounded status metadata', async () => {
  const store = new Store(':memory:');
  const token = 'codex-probe-auth-token-long-enough-to-pass';
  let probeCalls = 0;
  const status: CodexAppServerStatus = { available: true, version: '0.174.0-alpha.17', transport: 'stdio', inferenceStarted: false };
  const app = createApi(store, token, undefined, undefined, undefined, async () => { probeCalls++; return status; });
  try {
    const unauthorized = await app.request('/v1/system/codex-app-server/probe', { method: 'POST' });
    assert.equal(unauthorized.status, 401);
    assert.equal(probeCalls, 0);
    const response = await app.request('/v1/system/codex-app-server/probe', {
      method: 'POST', headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), status);
    assert.equal(probeCalls, 1);
  } finally { app.dispose(); store.close(); }
});
