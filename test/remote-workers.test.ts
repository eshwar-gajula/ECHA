import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';
import { runRemoteWorker, summarizeRemoteText, workerEndpoint } from '../src/remote-worker-client.js';
import { serve } from '@hono/node-server';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('project privacy API revokes remote credentials and quarantines work before cloud access can be restored', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Privacy');
  const token = 'remote-privacy-test-token-'.repeat(3);
  const api = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const base = `/v1/projects/${project.id}`;
  const post = (path: string, body: unknown) => api.request(path, { method: 'POST', headers, body: JSON.stringify(body) });
  const privacy = (revision: number, value: string) => api.request(`${base}/privacy`, {
    method: 'PUT', headers, body: JSON.stringify({ revision, privacy: value })
  });
  try {
    const registered = await post(`${base}/remote-workers`, { name: 'Worker', ttlSeconds: 60, capacity: 100 });
    assert.equal(registered.status, 201);
    const worker = await registered.json() as { token: string };
    const queued = await post(`${base}/remote-jobs`, { input: 'Synthetic report', key: 'privacy-test' });
    assert.equal(queued.status, 201);
    const claim = await api.request('/worker/v1/claim', { method: 'POST', headers: { authorization: `Bearer ${worker.token}` } });
    assert.ok((await claim.json() as { job: unknown }).job);
    assert.equal((await privacy(0, 'local-only')).status, 200);
    assert.equal((await api.request('/worker/v1/claim', { method: 'POST', headers: { authorization: `Bearer ${worker.token}` } })).status, 401);
    assert.equal((await post(`${base}/remote-workers`, { name: 'Other', ttlSeconds: 60, capacity: 100 })).status, 403);
    assert.equal((await privacy(1, 'cloud-assisted')).status, 200);
    const state = await (await api.request(`${base}/remote-workers`, { headers })).json() as { jobs: Array<{ state: string }> };
    assert.equal(state.jobs[0]?.state, 'review');
    assert.equal((await api.request('/worker/v1/claim', { method: 'POST', headers: { authorization: `Bearer ${worker.token}` } })).status, 401);
  } finally { api.dispose(); store.close(); }
});

test('schema 53 migration preserves projects and remote leases recover into review after restart', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-remote-recovery-'));
  const path = join(directory, 'echa.db');
  let store = new Store(path);
  let now = Date.now();
  try {
    const project = store.createProject('Persisted project');
    store.db.exec('DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP TABLE remote_jobs; DROP TABLE remote_workers; PRAGMA user_version=53');
    store.close();
    store = new Store(path);
    assert.equal(store.getProject(project.id)?.name, 'Persisted project');
    let workers = new RemoteWorkers(store, () => now);
    const worker = workers.register(project.id, 'Remote', 60);
    const job = workers.enqueue(project.id, 'A bounded report.', 'restart');
    assert.equal(workers.claim(worker.token)?.id, job.id);
    store.close();
    store = new Store(path);
    now += 31_000;
    workers = new RemoteWorkers(store, () => now);
    assert.equal((workers.jobs(project.id)[0] as { state: string }).state, 'review');
    assert.equal(workers.claim(worker.token), null);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('worker capacity matches queued input and skips incompatible jobs without blocking other work', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Capacity');
    const workers = new RemoteWorkers(store);
    const small = workers.register(project.id, 'Small', 60, 5);
    const large = workers.register(project.id, 'Large', 60, 100);
    assert.throws(() => workers.register(project.id, 'Invalid', 60, 0), /INVALID_WORKER/u);
    const long = workers.enqueue(project.id, 'Longer report', 'long');
    const short = workers.enqueue(project.id, 'Hi 🌍', 'short');
    assert.equal(workers.claim(small.token)?.id, short.id);
    assert.equal(workers.claim(large.token)?.id, long.id);
    assert.equal((workers.jobs(project.id).find(job => (job as { id: string }).id === short.id) as { requiredCapacity: number }).requiredCapacity, 4);
  } finally { store.close(); }
});

test('schema 54 upgrades existing workers and derives queued job capacity', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-worker-capacity-migration-'));
  const path = join(directory, 'echa.db');
  let store = new Store(path);
  try {
    const project = store.createProject('Upgrade');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Existing', 60);
    const job = workers.enqueue(project.id, 'Hello 🌍', 'existing');
    store.db.exec(`DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; ALTER TABLE remote_workers DROP COLUMN capability;
      ALTER TABLE remote_workers DROP COLUMN capacity;
      ALTER TABLE remote_jobs DROP COLUMN required_capacity; PRAGMA user_version=54;`);
    store.close();
    store = new Store(path);
    const upgraded = new RemoteWorkers(store);
    assert.equal((upgraded.jobs(project.id)[0] as { requiredCapacity: number }).requiredCapacity, 7);
    assert.equal(upgraded.claim(worker.token)?.id, job.id);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('remote worker leases are scoped, exclusive, revocable and never replay after expiry', () => {
  const store = new Store(':memory:');
  let now = Date.now();
  const workers = new RemoteWorkers(store, () => now);
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    const one = workers.register(a.id, 'Worker A', 60), two = workers.register(a.id, 'Worker B', 60);
    const other = workers.register(b.id, 'Other', 60);
    assert.ok(!JSON.stringify(workers.list(a.id)).includes(one.token));
    const job = workers.enqueue(a.id, 'Summarize this text.', 'request-1');
    assert.deepEqual(workers.enqueue(a.id, 'Summarize this text.', 'request-1'), job);
    assert.throws(() => workers.enqueue(a.id, 'Changed', 'request-1'), /REMOTE_JOB_CONFLICT/u);
    assert.equal(workers.hasOnlineWorker(b.id), false);
    assert.equal(workers.claim(other.token), null);
    assert.equal(workers.hasOnlineWorker(b.id), true);
    const lease = workers.claim(one.token);
    assert.ok(lease);
    assert.equal(workers.hasOnlineWorker(a.id), true);
    assert.equal(lease.id, job.id);
    assert.equal(workers.claim(two.token), null);
    assert.throws(() => workers.claim(one.token), /WORKER_BUSY/u);
    assert.throws(() => workers.complete(two.token, job.id, lease.lease, 'forged'), /REMOTE_LEASE_INVALID/u);
    now += 20_000;
    workers.heartbeat(one.token, job.id, lease.lease);
    now += 31_000;
    assert.throws(() => workers.complete(one.token, job.id, lease.lease, 'late'), /REMOTE_LEASE_INVALID/u);
    assert.equal((workers.jobs(a.id)[0] as { state: string }).state, 'review');
    assert.equal(workers.claim(two.token), null, 'expired work is never automatically replayed');
    assert.throws(() => workers.retryReviewed(b.id, job.id), /REMOTE_JOB_NOT_CANCELLABLE/u);
    const retry = workers.retryReviewed(a.id, job.id);
    assert.notEqual(retry.id, job.id);
    const retried = workers.claim(two.token);
    assert.ok(retried);
    assert.equal(retried.id, retry.id);
    assert.notEqual(retried.lease, lease.lease);
    workers.cancel(a.id, retry.id);
    assert.throws(() => workers.complete(two.token, retry.id, retried.lease, 'late'), /REMOTE_LEASE_INVALID/u);
    const second = workers.enqueue(a.id, 'Another text', 'request-2');
    const secondLease = workers.claim(two.token);
    assert.ok(secondLease);
    workers.revoke(a.id, two.id);
    now += 61_000;
    assert.equal(workers.hasOnlineWorker(a.id), false);
    assert.throws(() => workers.heartbeat(two.token, second.id, secondLease.lease), /WORKER_UNAUTHORIZED/u);
    assert.equal((workers.jobs(a.id).find(row => (row as { id: string }).id === second.id) as { state: string }).state, 'review');
    assert.throws(() => workers.claim(one.token), /WORKER_UNAUTHORIZED/u);
  } finally { store.close(); }
});

test('local-only policy fences remote work and restriction invalidates outstanding credentials and leases', () => {
  const store = new Store(':memory:');
  let now = Date.now();
  const workers = new RemoteWorkers(store, () => now);
  try {
    const a = store.createProject('Restricted'), b = store.createProject('Independent');
    const worker = workers.register(a.id, 'A', 60), other = workers.register(b.id, 'B', 60);
    const leased = workers.enqueue(a.id, 'Leased work.', 'leased');
    now += 1;
    const queued = workers.enqueue(a.id, 'Queued work.', 'queued');
    const independent = workers.enqueue(b.id, 'Independent work.', 'other');
    const lease = workers.claim(worker.token);
    assert.ok(lease);
    assert.equal(lease.id, leased.id);
    const policy = store.getProjectPrivacyPolicy(a.id)!;
    store.setProjectPrivacyPolicy(a.id, policy.revision, 'local-only');
    assert.equal(workers.hasOnlineWorker(a.id), false);
    assert.throws(() => workers.register(a.id, 'New', 60), /PROJECT_PRIVACY_RESTRICTED/u);
    assert.throws(() => workers.enqueue(a.id, 'New work.', 'new'), /PROJECT_PRIVACY_RESTRICTED/u);
    assert.throws(() => workers.claim(worker.token), /WORKER_UNAUTHORIZED/u);
    assert.throws(() => workers.heartbeat(worker.token, leased.id, lease.lease), /WORKER_UNAUTHORIZED/u);
    assert.throws(() => workers.complete(worker.token, leased.id, lease.lease, 'Result'), /WORKER_UNAUTHORIZED/u);
    assert.throws(() => workers.retryReviewed(a.id, leased.id), /PROJECT_PRIVACY_RESTRICTED/u);
    workers.restrictProject(a.id);
    const states = new Map((workers.jobs(a.id) as { id: string; state: string }[]).map(job => [job.id, job.state]));
    assert.equal(states.get(leased.id), 'review');
    assert.equal(states.get(queued.id), 'review');
    const revoked = store.db.prepare('SELECT lease_hash,lease_expires_at FROM remote_jobs WHERE id=?').get(leased.id);
    assert.deepEqual({ ...revoked }, { lease_hash: null, lease_expires_at: null });
    assert.equal(workers.claim(other.token)?.id, independent.id);
    store.setProjectPrivacyPolicy(a.id, policy.revision + 1, 'cloud-assisted');
    assert.throws(() => workers.claim(worker.token), /WORKER_UNAUTHORIZED/u, 'old credential must not reactivate');
    const replacement = workers.register(a.id, 'Replacement', 60);
    assert.equal(workers.claim(replacement.token), null, 'reviewed work does not replay automatically');
    const retry = workers.retryReviewed(a.id, leased.id);
    assert.notEqual(retry.id, leased.id);
    assert.equal(workers.claim(replacement.token)?.id, retry.id);
    assert.throws(() => workers.restrictProject(b.id), /PROJECT_PRIVACY_NOT_RESTRICTED/u);
    assert.throws(() => workers.restrictProject('missing'), /PROJECT_NOT_FOUND/u);
  } finally { store.close(); }
});

test('a real loopback HTTP worker processes an explicitly queued job and rejects unsafe endpoints', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, randomBytes(32).toString('hex'));
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const endpoint = 'http://127.0.0.1:' + address.port;
    const workers = new RemoteWorkers(store);
    const project = store.createProject('HTTP worker');
    const worker = workers.register(project.id, 'Local test worker', 60);
    workers.enqueue(project.id, 'First sentence. Second sentence.', 'http-job');
    await runRemoteWorker(endpoint, worker.token, new AbortController().signal, fetch, true);
    const job = workers.jobs(project.id)[0] as { state: string; result: string };
    assert.equal(job.state, 'completed');
    assert.equal(job.result, summarizeRemoteText('First sentence. Second sentence.'));
    assert.throws(() => workerEndpoint('http://example.com'), /WORKER_ENDPOINT_REQUIRES_TLS/u);
    assert.throws(() => workerEndpoint('https://user:pass@example.com'), /WORKER_ENDPOINT_REQUIRES_TLS/u);
    assert.equal(workerEndpoint('https://example.com').protocol, 'https:');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    app.dispose(); store.close();
  }
});

test('remote API separates owner credentials from worker credentials and completes once', async () => {
  const store = new Store(':memory:');
  const owner = randomBytes(32).toString('hex'), app = createApi(store, owner);
  const post = (path: string, token: string, body: unknown = {}) => app.request(path, {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  try {
    const project = store.createProject('Remote');
    const base = '/v1/projects/' + project.id;
    assert.equal((await post(base + '/remote-workers', 'bad', { name: 'Worker', ttlSeconds: 60 })).status, 401);
    const registered = await post(base + '/remote-workers', owner, { name: 'Worker', ttlSeconds: 60 });
    assert.equal(registered.status, 201);
    const worker = await registered.json() as { id: string; token: string };
    assert.equal((await post(base + '/remote-jobs', worker.token, { input: 'test', key: 'a' })).status, 401);
    const queued = await post(base + '/remote-jobs', owner, { input: 'Summarize a sample.', key: 'a' });
    const job = await queued.json() as { id: string };
    assert.equal((await post('/worker/v1/claim', owner)).status, 401);
    const claimed = await (await post('/worker/v1/claim', worker.token)).json() as { job: { id: string; lease: string } };
    assert.equal(claimed.job.id, job.id);
    const path = '/worker/v1/jobs/' + job.id + '/complete';
    assert.equal((await post(path, worker.token, { lease: claimed.job.lease, result: 'Summary' })).status, 200);
    assert.equal((await post(path, worker.token, { lease: claimed.job.lease, result: 'Summary' })).status, 200);
    assert.equal((await post(path, worker.token, { lease: claimed.job.lease, result: 'Different' })).status, 409);
    const listing = await app.request(base + '/remote-workers', { headers: { authorization: 'Bearer ' + owner } });
    const text = await listing.text();
    assert.ok(!text.includes(worker.token) && !text.includes(claimed.job.lease));
    assert.ok(text.includes('Summary'));
  } finally { app.dispose(); store.close(); }
});
