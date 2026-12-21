import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';

test('legacy unsafe queued input is quarantined before claim and cannot be retried', async () => {
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex');
  const api = createApi(store, token);
  try {
    const project = store.createProject('Legacy queue');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    const unsafe = workers.enqueue(project.id, 'Previously safe.', 'old');
    const sensitive = ['Basic', randomBytes(24).toString('base64')].join(' ');
    store.db.prepare('UPDATE remote_jobs SET input=?,created_at=? WHERE id=?').run(sensitive, '2000-01-01T00:00:00.000Z', unsafe.id);
    const normal = workers.enqueue(project.id, 'A valid report.', 'new');
    const response = await api.request('/worker/v1/claim', { method: 'POST', headers: { authorization: `Bearer ${worker.token}` } });
    const claimed = await response.json() as { job: { id: string; input: string } };
    assert.equal(claimed.job.id, normal.id);
    assert.equal(claimed.job.input, 'A valid report.');
    assert.equal(workers.jobs(project.id).find(job => job.id === unsafe.id)?.state, 'review');
    assert.equal(workers.jobs(project.id).find(job => job.id === unsafe.id)?.input, '[Restricted content]');
    assert.throws(() => workers.retryReviewed(project.id, unsafe.id), /INVALID_REMOTE_JOB/u);
    const listed = await api.request(`/v1/projects/${project.id}/remote-workers`, { headers: { authorization: `Bearer ${token}` } });
    assert.ok(!(await listed.text()).includes(sensitive));
    assert.equal(workers.cancelReviewed(project.id, unsafe.id).decision, 'cancel');
  } finally { api.dispose(); store.close(); }
});

test('reviewed retry creates a distinct durable identity and fences the old lease', () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-review-')), path = join(dir, 'store.db');
  let store: Store | undefined = new Store(path);
  let now = Date.now();
  try {
    const project = store.createProject('Owner'), other = store.createProject('Other');
    let workers = new RemoteWorkers(store, () => now);
    const worker = workers.register(project.id, 'Worker', 120);
    const old = workers.enqueue(project.id, 'Release report.', 'original');
    const lease = workers.claim(worker.token)!;
    now += 31_000;
    const retry = workers.retryReviewed(project.id, old.id);
    assert.notEqual(retry.id, old.id);
    assert.equal(retry.review.retryJobId, retry.id);
    assert.throws(() => workers.complete(worker.token, old.id, lease.lease, 'late'), /LEASE_INVALID/u);
    assert.throws(() => workers.cancelReviewed(project.id, old.id), /JOB_CONFLICT/u);
    assert.equal(workers.reviewDecision(other.id, old.id), undefined);
    store.close(); store = undefined;
    store = new Store(path);
    workers = new RemoteWorkers(store, () => now);
    assert.deepEqual(workers.retryReviewed(project.id, old.id), retry);
    assert.equal(workers.claim(worker.token)?.id, retry.id);
    const rows = workers.jobs(project.id);
    assert.equal(rows.find(row => row.id === old.id)?.state, 'cancelled');
    assert.deepEqual(rows.find(row => row.id === old.id)?.review, retry.review);
    assert.equal(rows.find(row => row.id === retry.id)?.review, null);
    assert.equal(rows.length, 2);
  } finally { store?.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('review cancellation is idempotent under local-only policy and blocks a later retry', () => {
  const store = new Store(':memory:');
  let now = Date.now();
  try {
    const project = store.createProject('Owner');
    const workers = new RemoteWorkers(store, () => now);
    const worker = workers.register(project.id, 'Worker', 120);
    const job = workers.enqueue(project.id, 'Report.', 'one');
    workers.claim(worker.token);
    now += 31_000;
    store.setProjectPrivacyPolicy(project.id, 0, 'local-only');
    workers.restrictProject(project.id);
    assert.throws(() => workers.retryReviewed(project.id, job.id), /PRIVACY_RESTRICTED/u);
    const decision = workers.cancelReviewed(project.id, job.id);
    assert.deepEqual(workers.cancelReviewed(project.id, job.id), decision);
    assert.equal(decision.retryJobId, null);
    store.setProjectPrivacyPolicy(project.id, 1, 'cloud-assisted');
    assert.throws(() => workers.retryReviewed(project.id, job.id), /JOB_CONFLICT/u);
    assert.throws(() => workers.claim(worker.token), /WORKER_UNAUTHORIZED/u);
  } finally { store.close(); }
});
