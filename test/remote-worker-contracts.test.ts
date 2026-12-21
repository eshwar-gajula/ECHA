import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { remoteCompleteInputSchema, remoteJobInputSchema, remoteWorkerOpenApiPaths, remoteWorkerRegisterSchema } from '../src/remote-worker-contracts.js';
import { Store } from '../src/storage.js';
import { Value } from 'typebox/value';

test('remote worker schemas constrain credentials, input and registration', () => {
  assert.equal(Value.Check(remoteWorkerRegisterSchema, { name: 'Worker', ttlSeconds: 60, capacity: 1 }), true);
  assert.equal(Value.Check(remoteWorkerRegisterSchema, { name: 'Worker', ttlSeconds: 59 }), false);
  assert.equal(Value.Check(remoteJobInputSchema, { input: 'Summarize', key: 'request-1' }), true);
  assert.equal(Value.Check(remoteJobInputSchema, { input: 'Summarize', key: 'bad key' }), false);
  assert.equal(Value.Check(remoteCompleteInputSchema, { lease: 'short', result: 'text' }), false);
});

test('published remote worker paths describe a real scoped registration, claim and completion', async () => {
  const store = new Store(':memory:');
  const token = 'remote-worker-contract-test-'.repeat(3);
  const app = createApi(store, token);
  const post = (path: string, credential: string, body?: object) => app.request(path, { method: 'POST',
    headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}) });
  try {
    const project = store.createProject('Remote contracts');
    const base = `/v1/projects/${project.id}`;
    const doc = await (await app.request('/v1/openapi.json', { headers: { authorization: `Bearer ${token}` } })).json() as any;
    for (const [path, contract] of Object.entries(remoteWorkerOpenApiPaths)) {
      assert.deepEqual(doc.paths[path], JSON.parse(JSON.stringify(contract)));
    }
    assert.deepEqual(doc.paths['/worker/v1/claim'].post.security, [{ workerBearerAuth: [] }]);
    assert.ok(doc.components.securitySchemes.workerBearerAuth);
    assert.equal((await app.request(base + '/remote-workers')).status, 401);
    assert.equal((await post('/worker/v1/claim', token)).status, 401, 'gateway token cannot claim jobs');
    const registered = await post(base + '/remote-workers', token, { name: 'Worker', ttlSeconds: 60, capacity: 200 });
    assert.equal(registered.status, 201);
    const worker = await registered.json() as { token: string; id: string };
    const queued = await post(base + '/remote-jobs', token, { input: 'Summarize a short text', key: 'request-1' });
    assert.equal(queued.status, 201);
    const job = await queued.json() as { id: string };
    const claim = await post('/worker/v1/claim', worker.token);
    assert.equal(claim.status, 200);
    const leased = (await claim.json() as { job: { id: string; lease: string } }).job;
    assert.equal(leased.id, job.id);
    const heartbeat = await post(`/worker/v1/jobs/${job.id}/heartbeat`, worker.token, { lease: leased.lease });
    assert.equal(heartbeat.status, 200);
    const completed = await post(`/worker/v1/jobs/${job.id}/complete`, worker.token, { lease: leased.lease, result: 'Summary' });
    assert.equal(completed.status, 200);
    assert.deepEqual(await completed.json(), { id: job.id, state: 'completed' });
    const listing = await app.request(base + '/remote-workers', { headers: { authorization: `Bearer ${token}` } });
    const data = await listing.json() as { workers: unknown[]; jobs: Array<{ state: string }> };
    assert.equal(data.jobs[0]?.state, 'completed');
    assert.ok(!JSON.stringify(data).includes(worker.token));
    assert.equal((await post(base + `/remote-workers/${worker.id}/revoke`, token)).status, 200);
    assert.equal((await post('/worker/v1/claim', worker.token)).status, 401);
  } finally { app.dispose(); store.close(); }
});
