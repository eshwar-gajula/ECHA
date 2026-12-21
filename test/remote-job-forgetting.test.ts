import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { createApi } from '../src/api.js';
import { forgetRemoteJob } from '../src/remote-job-forgetting.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';

test('forgetting a completed remote job removes text and fences retries without affecting other projects', () => {
  const store = new Store(':memory:');
  try {
    const p = store.createProject('P'), other = store.createProject('Other');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(p.id, 'Worker', 3600);
    const job = workers.enqueue(p.id, 'A private summary input.', 'first');
    const claim = workers.claim(worker.token);
    assert.ok(claim);
    workers.complete(worker.token, job.id, claim.lease, 'Private summary result.');
    const independent = workers.enqueue(other.id, 'Other project text.', 'first');
    assert.throws(() => forgetRemoteJob(store, p.id, job.id, independent.id), /INVALID_REMOTE_JOB_CONFIRMATION/u);
    assert.throws(() => forgetRemoteJob(store, other.id, job.id, job.id), /REMOTE_JOB_NOT_FOUND/u);
    assert.deepEqual(forgetRemoteJob(store, p.id, job.id, job.id), { jobId: job.id, forgotten: true });
    assert.deepEqual(forgetRemoteJob(store, p.id, job.id, job.id), { jobId: job.id, forgotten: true });
    const stored = store.db.prepare('SELECT input,result,request_key,lease_hash FROM remote_jobs WHERE id=?').get(job.id);
    assert.equal(stored?.input, '[Forgotten]'); assert.equal(stored?.result, null); assert.equal(stored?.lease_hash, null);
    assert.notEqual(stored?.request_key, 'first');
    assert.equal(Number(store.db.prepare('SELECT count(*) AS n FROM remote_completion_receipts WHERE job_id=?').get(job.id)?.n), 0);
    assert.equal(workers.jobPage(p.id, { state: 'completed', limit: 10 }).jobs[0]?.forgotten, true);
    assert.equal(workers.jobPage(other.id, { state: 'queued', limit: 10 }).jobs[0]?.id, independent.id);
    assert.throws(() => workers.enqueue(p.id, 'A private summary input.', 'first'), /REMOTE_JOB_CONFLICT/u);
    assert.throws(() => workers.complete(worker.token, job.id, claim.lease, 'Private summary result.'), /REMOTE_LEASE_INVALID/u);
    const events = store.db.prepare("SELECT payload FROM events WHERE scope_id=? AND type LIKE 'remote.%'").all(p.id);
    assert.deepEqual(events.map(event => JSON.parse(String(event.payload))), [{ jobId: job.id }]);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { store.close(); }
});

test('active and review jobs require resolution; forgetting preserves retry-chain references', () => {
  const store = new Store(':memory:');
  try {
    const p = store.createProject('P');
    const workers = new RemoteWorkers(store), worker = workers.register(p.id, 'Worker', 3600);
    const job = workers.enqueue(p.id, 'Input to review.', 'key');
    assert.throws(() => forgetRemoteJob(store, p.id, job.id, job.id), /REMOTE_JOB_NOT_TERMINAL/u);
    const claim = workers.claim(worker.token); assert.ok(claim);
    assert.throws(() => forgetRemoteJob(store, p.id, job.id, job.id), /REMOTE_JOB_NOT_TERMINAL/u);
    workers.abandon(worker.token, job.id, claim.lease);
    assert.throws(() => forgetRemoteJob(store, p.id, job.id, job.id), /REMOTE_JOB_NOT_TERMINAL/u);
    const retry = workers.retryReviewed(p.id, job.id);
    forgetRemoteJob(store, p.id, job.id, job.id);
    assert.equal(workers.reviewDecision(p.id, job.id)?.retryJobId, retry.id);
    assert.equal(workers.claim(worker.token)?.id, retry.id, 'an independently reviewed retry remains intact');
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { store.close(); }
});

test('authenticated owner API forgets only confirmed terminal jobs in the selected project', async () => {
  const store = new Store(':memory:');
  const credential = randomBytes(32).toString('hex');
  const app = createApi(store, credential);
  const headers = { authorization: `Bearer ${credential}`, 'content-type': 'application/json' };
  try {
    const project = store.createProject('Owner'), other = store.createProject('Other');
    const workers = new RemoteWorkers(store), worker = workers.register(project.id, 'Worker', 3600);
    const job = workers.enqueue(project.id, 'Private source text.', 'api-fixture');
    const base = (projectId: string) => `/v1/projects/${projectId}/remote-jobs`;
    const forget = (projectId: string, body: unknown, authenticated = true) => app.request(`${base(projectId)}/${job.id}/forget`, {
      method: 'POST', headers: authenticated ? headers : { 'content-type': 'application/json' }, body: JSON.stringify(body)
    });
    assert.equal((await forget(project.id, { confirmId: job.id }, false)).status, 401);
    assert.equal((await forget(project.id, { confirmId: job.id, unexpected: true })).status, 400);
    assert.equal((await forget(project.id, { confirmId: other.id })).status, 400);
    assert.equal((await forget(project.id, { confirmId: job.id })).status, 409, 'queued jobs cannot be forgotten');
    assert.equal((await forget(other.id, { confirmId: job.id })).status, 404);
    const lease = workers.claim(worker.token); assert.ok(lease);
    assert.equal((await forget(project.id, { confirmId: job.id })).status, 409, 'leased jobs cannot be forgotten');
    workers.complete(worker.token, job.id, lease.lease, 'Private output text.');
    // Owner cleanup remains available after cloud access is revoked.
    store.setProjectPrivacyPolicy(project.id, 0, 'local-only');
    const response = await forget(project.id, { confirmId: job.id });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { jobId: job.id, forgotten: true });
    assert.equal((await forget(project.id, { confirmId: job.id })).status, 200, 'retries are idempotent');
    const listing = await app.request(`${base(project.id)}?state=completed`, { headers });
    assert.equal(listing.status, 200);
    assert.equal(listing.headers.get('cache-control'), 'no-store');
    const body = await listing.json() as { jobs: Array<{ id: string; input: string; result: string | null; forgotten: boolean }> };
    assert.deepEqual(body.jobs.map(({ id, input, result, forgotten }) => ({ id, input, result, forgotten })),
      [{ id: job.id, input: '[Forgotten]', result: null, forgotten: true }]);
    assert.equal((await app.request(`${base(other.id)}?state=completed`, { headers })).status, 200);
  } finally { await app.dispose(); store.close(); }
});
