import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';

test('untrusted remote results containing credentials are rejected without persistence or consuming the lease', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Result privacy');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    const job = workers.enqueue(project.id, 'Summarize this report.', 'privacy-test');
    const lease = workers.claim(worker.token)!;
    const key = 'sk-' + 'z'.repeat(32);
    for (const result of [`Result ${key}`, 'password=fixture-password', `Bearer ${'b'.repeat(32)}`]) {
      assert.throws(() => workers.complete(worker.token, job.id, lease.lease, result), /INVALID_REMOTE_RESULT/u);
      const row = store.db.prepare('SELECT state,result FROM remote_jobs WHERE id=?').get(job.id) as { state: string; result: string | null };
      assert.equal(row.state, 'leased');
      assert.equal(row.result, null);
    }
    assert.deepEqual(workers.complete(worker.token, job.id, lease.lease, 'A safe summary.'), { id: job.id, state: 'completed' });
  } finally { store.close(); }
});

test('rejected remote output cannot bypass lease ownership or project boundaries', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('First');
    const other = store.createProject('Other');
    const workers = new RemoteWorkers(store);
    const owner = workers.register(project.id, 'Owner', 60);
    const foreign = workers.register(other.id, 'Foreign', 60);
    const job = workers.enqueue(project.id, 'Summary input', 'foreign-test');
    const lease = workers.claim(owner.token)!;
    assert.throws(() => workers.complete(foreign.token, job.id, lease.lease, 'Safe result'), /REMOTE_LEASE_INVALID/u);
    workers.revoke(project.id, owner.id);
    assert.throws(() => workers.complete(owner.token, job.id, lease.lease, 'Safe result'), /WORKER_UNAUTHORIZED/u);
    assert.equal((workers.jobs(project.id)[0] as { state: string }).state, 'review');
  } finally { store.close(); }
});
