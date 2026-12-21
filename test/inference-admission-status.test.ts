import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { InferenceAdmission } from '../src/inference-admission.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { inferenceAdmissionStatusSchema } from '../src/system-runtime-contracts.js';

test('authenticated admission status exposes current counts and no provider data', async () => {
  const admission = new InferenceAdmission({ minimumFreeBytes: 0 });
  const registry = new ModelRegistry([], fetch, { admission });
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const api = createApi(store, token, registry), headers = { authorization: `Bearer ${token}` };
  const signal = new AbortController();
  const lease = await admission.acquire({ privacy: 'local-only', kind: 'local' });
  const queued = admission.acquire({ privacy: 'local-only', kind: 'local', signal: signal.signal });
  const rejected = assert.rejects(queued, /INFERENCE_CANCELLED/u);
  try {
    const path = '/v1/system/inference-admission';
    assert.equal((await api.request(path)).status, 401);
    assert.equal((await api.request(path + '?model=private', { headers })).status, 400);
    const response = await api.request(path, { headers });
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const status: unknown = await response.json();
    assert.ok(Value.Check(inferenceAdmissionStatusSchema, status));
    assert.deepEqual(status, { local: { active: 1, queued: 1, limit: 1 }, 'cloud-gateway': { active: 0, queued: 0, limit: 4 } });
    signal.abort(); await rejected; lease.release();
    const after = await (await api.request(path, { headers })).json();
    assert.deepEqual(after.local, { active: 0, queued: 0, limit: 1 });
  } finally { signal.abort(); lease.release(); await rejected; admission.dispose(); await api.dispose(); store.close(); }
});

test('admission status reports unavailable when the registry is absent', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex'), api = createApi(store, token);
  try {
    assert.equal((await api.request('/v1/system/inference-admission', { headers: { authorization: `Bearer ${token}` } })).status, 503);
  } finally { await api.dispose(); store.close(); }
});
