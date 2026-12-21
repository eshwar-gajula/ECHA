import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store } from '../src/storage.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';

test('completion receipt survives restart and lease expiry without permitting a different worker, result or lease', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-completion-receipt-')), path = join(directory, 'echa.db');
  let store = new Store(path), now = Date.now();
  try {
    const project = store.createProject('Worker project'), other = store.createProject('Other project');
    let workers = new RemoteWorkers(store, () => now);
    const worker = workers.register(project.id, 'Worker', 120);
    const colleague = workers.register(project.id, 'Colleague', 120);
    const outsider = workers.register(other.id, 'Outsider', 120);
    const job = workers.enqueue(project.id, 'Report.', 'job');
    const lease = workers.claim(worker.token); assert.ok(lease);
    const completed = workers.complete(worker.token, job.id, lease.lease, 'Summary');
    const receipt = store.db.prepare('SELECT * FROM remote_completion_receipts WHERE job_id=?').get(job.id);
    assert.ok(receipt); assert.ok(!JSON.stringify(receipt).includes(lease.lease));
    assert.throws(() => store.db.prepare('UPDATE remote_completion_receipts SET result_sha256=? WHERE job_id=?').run('0'.repeat(64), job.id), /IMMUTABLE/u);
    store.close(); store = new Store(path); now += 31_000;
    workers = new RemoteWorkers(store, () => now);
    assert.deepEqual(workers.complete(worker.token, job.id, lease.lease, 'Summary'), completed);
    for (const [token, suppliedLease, result] of [[colleague.token, lease.lease, 'Summary'], [outsider.token, lease.lease, 'Summary'],
      [worker.token, 'a'.repeat(43), 'Summary'], [worker.token, lease.lease, 'Changed']]) {
      assert.throws(() => workers.complete(token!, job.id, suppliedLease!, result!), /REMOTE_LEASE_INVALID/u);
    }
    assert.equal(workers.claim(colleague.token), null);
    workers.revoke(project.id, worker.id);
    assert.throws(() => workers.complete(worker.token, job.id, lease.lease, 'Summary'), /WORKER_UNAUTHORIZED/u);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('legacy completed jobs have no replay receipt and privacy restriction fences existing receipts', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Privacy'), workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 120);
    const job = workers.enqueue(project.id, 'Report.', 'job');
    const lease = workers.claim(worker.token); assert.ok(lease);
    workers.complete(worker.token, job.id, lease.lease, 'Summary');
    store.setProjectPrivacyPolicy(project.id, 0, 'local-only');
    assert.throws(() => workers.complete(worker.token, job.id, lease.lease, 'Summary'), /WORKER_UNAUTHORIZED/u);
    assert.throws(() => workers.register(project.id, 'Replacement', 120), /PROJECT_PRIVACY_RESTRICTED/u);
    store.setProjectPrivacyPolicy(project.id, 1, 'cloud-assisted');
    assert.throws(() => workers.complete(worker.token, job.id, lease.lease, 'Summary'), /WORKER_UNAUTHORIZED/u);
    const replacement = workers.register(project.id, 'Replacement', 120);
    store.db.prepare('DELETE FROM remote_completion_receipts WHERE job_id=?').run(job.id);
    assert.throws(() => workers.complete(replacement.token, job.id, lease.lease, 'Summary'), /REMOTE_LEASE_INVALID/u);
  } finally { store.close(); }
});

test('schema 72 upgrades safely when the completion receipt table already exists', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-completion-migration-')), path = join(directory, 'echa.db');
  let store = new Store(path);
  try {
    const project = store.createProject('Existing');
    store.db.exec('PRAGMA user_version=72'); store.close(); store = new Store(path);
    assert.equal(Number(store.db.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION);
    assert.equal(store.getProject(project.id)?.name, 'Existing');
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
