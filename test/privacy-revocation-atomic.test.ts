import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store } from '../src/storage.js';
import { RemoteWorkers } from '../src/remote-workers.js';

test('privacy restriction rolls back with revocation failure and survives restart without reactivating workers', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-privacy-revoke-'));
  const path = join(directory, 'echa.db');
  let store = new Store(path);
  try {
    const project = store.createProject('Restricted'), other = store.createProject('Independent');
    let workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60), otherWorker = workers.register(other.id, 'Other', 60);
    const leased = workers.enqueue(project.id, 'Leased text', 'leased');
    const lease = workers.claim(worker.token)!;
    const queued = workers.enqueue(project.id, 'Queued text', 'queued');
    const otherJob = workers.enqueue(other.id, 'Other text', 'other');
    store.db.exec("CREATE TRIGGER fail_restriction BEFORE UPDATE ON remote_jobs BEGIN SELECT RAISE(ABORT,'simulated failure'); END");
    assert.throws(() => store.setProjectPrivacyPolicy(project.id, 0, 'local-only'), /simulated failure/u);
    assert.equal(store.getProjectPrivacyPolicy(project.id)?.privacy, 'cloud-assisted');
    assert.equal(store.db.prepare('SELECT revoked_at FROM remote_workers WHERE id=?').get(worker.id)?.revoked_at, null);
    store.db.exec('DROP TRIGGER fail_restriction');
    assert.equal(store.setProjectPrivacyPolicy(project.id, 0, 'local-only')?.revision, 1);
    store.close(); store = new Store(path); workers = new RemoteWorkers(store);
    const states = new Map(workers.jobs(project.id).map(job => [job.id, job.state]));
    assert.equal(states.get(leased.id), 'review'); assert.equal(states.get(queued.id), 'review');
    assert.equal(store.db.prepare('SELECT lease_hash FROM remote_jobs WHERE id=?').get(leased.id)?.lease_hash, null);
    assert.equal(store.setProjectPrivacyPolicy(project.id, 1, 'cloud-assisted')?.revision, 2);
    assert.throws(() => workers.complete(worker.token, leased.id, lease.lease, 'Late result'), /WORKER_UNAUTHORIZED/u);
    assert.throws(() => workers.claim(worker.token), /WORKER_UNAUTHORIZED/u);
    assert.equal(workers.claim(otherWorker.token)?.id, otherJob.id);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('re-enabling cloud repairs an interrupted legacy restriction before credentials can reactivate', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Legacy');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Old worker', 60);
    const job = workers.enqueue(project.id, 'Pending text', 'legacy');
    workers.claim(worker.token);
    // Simulate the former two-step policy update stopping after its first write.
    store.db.prepare("INSERT INTO project_privacy_policies(project_id,privacy,revision,updated_at) VALUES(?,'local-only',1,?)")
      .run(project.id, new Date().toISOString());
    assert.equal(store.setProjectPrivacyPolicy(project.id, 0, 'cloud-assisted'), null);
    assert.equal(store.setProjectPrivacyPolicy(project.id, 1, 'cloud-assisted')?.privacy, 'cloud-assisted');
    assert.throws(() => workers.claim(worker.token), /WORKER_UNAUTHORIZED/u);
    assert.equal(workers.jobs(project.id).find(row => row.id === job.id)?.state, 'review');
  } finally { store.close(); }
});
