import assert from 'node:assert/strict';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';

test('authenticated remote recovery preserves review decisions and fences the old lease', async () => {
  const store = new Store(':memory:');
  const token = 'remote-review-api-test-'.repeat(3);
  const api = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const post = (path: string, body?: unknown) => api.request(path, {
    method: 'POST', headers, ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  try {
    const project = store.createProject('Owner'), other = store.createProject('Other');
    const base = `/v1/projects/${project.id}`;
    const workerResponse = await post(`${base}/remote-workers`, { name: 'Worker', ttlSeconds: 60 });
    assert.equal(workerResponse.status, 201);
    const worker = await workerResponse.json() as { id: string; token: string };
    const queued = await (await post(`${base}/remote-jobs`, { input: 'A report.', key: 'review-api' })).json() as { id: string };
    const claim = await api.request('/worker/v1/claim', { method: 'POST', headers: { authorization: `Bearer ${worker.token}` } });
    const lease = (await claim.json() as { job: { lease: string } }).job.lease;
    assert.equal((await post(`${base}/remote-workers/${worker.id}/revoke`)).status, 200);
    const route = `${base}/remote-jobs/${queued.id}`;
    assert.equal((await api.request(`${route}/retry-reviewed`, { method: 'POST' })).status, 401);
    assert.equal((await post(`/v1/projects/${other.id}/remote-jobs/${queued.id}/cancel-reviewed`)).status, 409);
    const retry = await post(`${route}/retry-reviewed`);
    assert.equal(retry.status, 200);
    const decision = await retry.json() as { id: string; review: { retryJobId: string } };
    assert.notEqual(decision.id, queued.id);
    assert.equal(decision.review.retryJobId, decision.id);
    assert.deepEqual(await (await post(`${route}/retry-reviewed`)).json(), decision);
    assert.equal((await post(`${route}/cancel-reviewed`)).status, 409);
    const completion = await api.request(`/worker/v1/jobs/${queued.id}/complete`, { method: 'POST',
      headers: { authorization: `Bearer ${worker.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ lease, result: 'Late result.' }) });
    assert.equal(completion.status, 401);
    const list = await (await api.request(`${base}/remote-workers`, { headers })).json() as {
      jobs: Array<{ id: string; state: string; review: unknown }>
    };
    assert.deepEqual(list.jobs.find(job => job.id === queued.id)?.review, decision.review);
    assert.equal(list.jobs.find(job => job.id === queued.id)?.state, 'cancelled');
    assert.equal(list.jobs.find(job => job.id === decision.id)?.state, 'queued');
    assert.equal((await api.request(`${base}/privacy`, { method: 'PUT', headers,
      body: JSON.stringify({ revision: 0, privacy: 'local-only' }) })).status, 200);
    assert.equal((await post(`${base}/remote-jobs/${decision.id}/retry-reviewed`)).status, 403);
    assert.equal((await post(`${base}/remote-jobs/${decision.id}/cancel-reviewed`)).status, 200);
  } finally { api.dispose(); store.close(); }
});
