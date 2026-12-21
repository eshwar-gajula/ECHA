import assert from 'node:assert/strict';
import test from 'node:test';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';

test('remote lifecycle emits scoped metadata once without job text, results or credentials', () => {
  const store = new Store(':memory:');
  const project = store.createProject('Remote'), other = store.createProject('Other');
  let now = Date.now();
  const workers = new RemoteWorkers(store, () => now);
  try {
    const worker = workers.register(project.id, 'Worker', 120);
    const first = workers.enqueue(project.id, 'Private report input', 'first');
    const lease = workers.claim(worker.token)!;
    workers.complete(worker.token, first.id, lease.lease, 'Private report result');
    workers.complete(worker.token, first.id, lease.lease, 'Private report result');
    const second = workers.enqueue(project.id, 'Another report', 'second');
    workers.claim(worker.token);
    now += 31_000;
    workers.jobs(project.id);
    workers.cancelReviewed(project.id, second.id);
    workers.cancelReviewed(project.id, second.id);
    workers.revoke(project.id, worker.id);
    const events = store.events(project.id, 0, 100).filter(event => event.type.startsWith('remote.'));
    assert.deepEqual(events.map(event => event.type), ['remote.queued', 'remote.leased', 'remote.completed',
      'remote.queued', 'remote.leased', 'remote.review', 'remote.cancelled', 'remote.worker-revoked']);
    const serialized = JSON.stringify(events);
    for (const value of [worker.token, lease.lease, 'Private report input', 'Private report result']) assert.ok(!serialized.includes(value));
    assert.equal(store.events(other.id, 0, 100).filter(event => event.type.startsWith('remote.')).length, 0);
  } finally { store.close(); }
});
