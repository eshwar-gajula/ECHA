import assert from 'node:assert/strict';
import test from 'node:test';
import { RemoteWorkers } from '../src/remote-workers.js';
import { startRemoteLeaseMonitor } from '../src/remote-lease-monitor.js';
import { Store } from '../src/storage.js';

test('lease reconciliation quarantines expired work once without requiring an owner read', () => {
  const store = new Store(':memory:');
  const project = store.createProject('Lease monitor');
  let now = Date.now();
  const workers = new RemoteWorkers(store, () => now);
  try {
    const worker = workers.register(project.id, 'Worker', 120);
    const job = workers.enqueue(project.id, 'Synthetic report', 'monitor');
    const lease = workers.claim(worker.token)!;
    now += 31_000;
    assert.equal(workers.reconcileExpired(), 1);
    assert.equal(workers.reconcileExpired(), 0);
    const row = store.db.prepare('SELECT state FROM remote_jobs WHERE id=?').get(job.id);
    assert.equal(row?.state, 'review');
    assert.throws(() => workers.complete(worker.token, job.id, lease.lease, 'Result'), /REMOTE_LEASE_INVALID/u);
    assert.equal(store.events(project.id).filter(event => event.type === 'remote.review').length, 1);
  } finally { store.close(); }
});

test('monitor runs immediately, reports errors safely and can be stopped', () => {
  let calls = 0, errors = 0;
  const stop = startRemoteLeaseMonitor({ reconcileExpired: () => { calls++; throw new Error('fixture'); } }, () => errors++);
  stop(); stop();
  assert.equal(calls, 1); assert.equal(errors, 1);
});
