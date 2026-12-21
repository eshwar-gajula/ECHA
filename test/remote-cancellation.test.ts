import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';
import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import { migrateRemoteCancellations } from '../src/remote-cancellation-migration.js';

test('cancellation receipts survive restart, remain project scoped and never replay leased work', () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-cancel-receipt-'));
  const path = join(dir, 'echa.db');
  let store = new Store(path);
  try {
    const project = store.createProject('Owner'), other = store.createProject('Other');
    let workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    const queued = workers.enqueue(project.id, 'Queued text', 'queued');
    const queuedReceipt = workers.cancel(project.id, queued.id);
    assert.equal(queuedReceipt.state, 'cancelled');
    const leased = workers.enqueue(project.id, 'Leased text', 'leased');
    const claim = workers.claim(worker.token)!;
    assert.equal(claim.id, leased.id);
    const leasedReceipt = workers.cancel(project.id, leased.id);
    assert.equal(leasedReceipt.state, 'review');
    assert.throws(() => workers.complete(worker.token, leased.id, claim.lease, 'Late result'), /REMOTE_LEASE_INVALID/u);
    assert.throws(() => workers.cancel(other.id, leased.id), /REMOTE_JOB_NOT_CANCELLABLE/u);
    const retry = workers.retryReviewed(project.id, leased.id);
    store.close(); store = new Store(path); workers = new RemoteWorkers(store);
    assert.deepEqual(workers.cancel(project.id, queued.id), queuedReceipt);
    assert.deepEqual(workers.cancel(project.id, leased.id), leasedReceipt, 'receipt describes the original cancellation');
    assert.equal(workers.claim(worker.token)?.id, retry.id, 'only the explicitly reviewed retry may be claimed');
    assert.equal(Number(store.db.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('cancellation and receipt are atomic and API retries return the same receipt', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Atomic');
  const workers = new RemoteWorkers(store);
  const job = workers.enqueue(project.id, 'Synthetic input', 'atomic');
  const token = 'cancellation-api-test-'.repeat(3), api = createApi(store, token);
  const request = () => api.request(`/v1/projects/${project.id}/remote-jobs/${job.id}/cancel`, {
    method: 'POST', headers: { authorization: `Bearer ${token}` }
  });
  try {
    store.db.exec("CREATE TRIGGER fail_cancel BEFORE INSERT ON remote_cancellation_receipts BEGIN SELECT RAISE(ABORT,'test'); END");
    assert.throws(() => workers.cancel(project.id, job.id));
    assert.equal((workers.jobs(project.id)[0] as { state: string }).state, 'queued');
    store.db.exec('DROP TRIGGER fail_cancel');
    const first = await request(); assert.equal(first.status, 200);
    const receipt = await first.json();
    assert.deepEqual(await (await request()).json(), receipt);
    assert.equal((await api.request(`/v1/projects/${project.id}/remote-jobs/${job.id}/cancel`, { method: 'POST' })).status, 401);
  } finally { await api.dispose(); store.close(); }
});

test('migration rejects a conflicting cancellation receipt table', () => {
  const store = new Store(':memory:');
  try {
    store.db.exec('DROP TABLE remote_cancellation_receipts; CREATE TABLE remote_cancellation_receipts(project_id TEXT,job_id TEXT,state TEXT,cancelled_at TEXT)');
    assert.throws(() => migrateRemoteCancellations(store.db), /INVALID_REMOTE_CANCELLATION_SCHEMA/u);
  } finally { store.close(); }
});
