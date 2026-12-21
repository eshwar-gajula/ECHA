import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';

test('expired leases clear credentials and record one review event', () => {
  const store = new Store(':memory:');
  let now = Date.now();
  const workers = new RemoteWorkers(store, () => now);
  try {
    const project = store.createProject('Expiry');
    const worker = workers.register(project.id, 'Worker', 60);
    const job = workers.enqueue(project.id, 'Private report content.', 'expiry');
    const lease = workers.claim(worker.token); assert.ok(lease);
    now += 31_000;
    assert.equal(workers.reconcileExpired(), 1);
    assert.equal(workers.reconcileExpired(), 0);
    const row = store.db.prepare('SELECT state,lease_hash,lease_expires_at FROM remote_jobs WHERE id=?').get(job.id);
    assert.deepEqual({ ...row }, { state: 'review', lease_hash: null, lease_expires_at: null });
    const events = store.db.prepare("SELECT payload FROM events WHERE scope_id=? AND type='remote.review'").all(project.id);
    assert.equal(events.length, 1);
    assert.deepEqual(JSON.parse(String(events[0]!.payload)), { jobId: job.id, workerId: worker.id });
    assert.throws(() => workers.complete(worker.token, job.id, lease.lease, 'Late result'), /REMOTE_LEASE_INVALID/u);
  } finally { store.close(); }
});

test('privacy restriction audits only changed workers and jobs, without leaking content or repeating', () => {
  const store = new Store(':memory:');
  const workers = new RemoteWorkers(store);
  try {
    const project = store.createProject('Restricted'), other = store.createProject('Other');
    const worker = workers.register(project.id, 'Worker', 60);
    const unrelated = workers.register(other.id, 'Other', 60);
    const leased = workers.enqueue(project.id, 'Leased report.', 'leased');
    assert.ok(workers.claim(worker.token));
    const queued = workers.enqueue(project.id, 'Queued report.', 'queued');
    // Simulate an older interrupted policy change before its cleanup ran.
    store.db.prepare(`INSERT INTO project_privacy_policies(project_id,privacy,revision,updated_at) VALUES(?,'local-only',1,?)
      ON CONFLICT(project_id) DO UPDATE SET privacy='local-only',revision=1,updated_at=excluded.updated_at`)
      .run(project.id, new Date().toISOString());
    workers.restrictProject(project.id); workers.restrictProject(project.id);
    const events = store.db.prepare("SELECT type,payload FROM events WHERE scope_id=? AND type IN ('remote.review','remote.worker-revoked')")
      .all(project.id).map(row => ({ type: row.type, payload: JSON.parse(String(row.payload)) as unknown }));
    assert.deepEqual(events, [
      { type: 'remote.review', payload: { jobId: leased.id, workerId: worker.id } },
      { type: 'remote.review', payload: { jobId: queued.id } },
      { type: 'remote.worker-revoked', payload: { workerId: worker.id } }
    ]);
    assert.ok(store.db.prepare('SELECT 1 FROM remote_workers WHERE id=? AND revoked_at IS NULL').get(unrelated.id));
    assert.doesNotMatch(JSON.stringify(events), /report|Leased|Queued/u);
  } finally { store.close(); }
});

test('legacy unsafe queued inputs are quarantined with a content-free review event', () => {
  const store = new Store(':memory:');
  const workers = new RemoteWorkers(store);
  try {
    const project = store.createProject('Legacy');
    const worker = workers.register(project.id, 'Worker', 60);
    const unsafe = workers.enqueue(project.id, 'Initially safe.', 'legacy');
    store.db.prepare('UPDATE remote_jobs SET input=? WHERE id=?').run('api' + '_key=' + 'x'.repeat(40), unsafe.id);
    assert.equal(workers.claim(worker.token), null);
    const event = store.db.prepare("SELECT payload FROM events WHERE scope_id=? AND type='remote.review'").get(project.id);
    assert.ok(event); assert.deepEqual(JSON.parse(String(event.payload)), { jobId: unsafe.id });
    assert.equal((store.db.prepare('SELECT state FROM remote_jobs WHERE id=?').get(unsafe.id) as { state: string }).state, 'review');
  } finally { store.close(); }
});

test('policy transaction rolls back revocation and audit together on failure', () => {
  const store = new Store(':memory:');
  const workers = new RemoteWorkers(store);
  try {
    const project = store.createProject('Atomic policy');
    const worker = workers.register(project.id, 'Worker', 60);
    const job = workers.enqueue(project.id, 'Bounded report.', 'atomic');
    assert.ok(workers.claim(worker.token));
    store.db.exec(`CREATE TRIGGER reject_revocation_audit BEFORE INSERT ON events
      WHEN NEW.type='remote.worker-revoked' BEGIN SELECT RAISE(ABORT,'audit unavailable'); END;`);
    const revision = store.getProjectPrivacyPolicy(project.id)!.revision;
    assert.throws(() => store.setProjectPrivacyPolicy(project.id, revision, 'local-only'));
    assert.equal(store.getProjectPrivacyPolicy(project.id)?.privacy, 'cloud-assisted');
    assert.ok(store.db.prepare("SELECT 1 FROM remote_workers WHERE id=? AND revoked_at IS NULL").get(worker.id));
    assert.ok(store.db.prepare("SELECT 1 FROM remote_jobs WHERE id=? AND state='leased' AND lease_hash IS NOT NULL").get(job.id));
    assert.equal(store.db.prepare("SELECT 1 FROM events WHERE scope_id=? AND type='remote.review'").get(project.id), undefined);
    store.db.exec('DROP TRIGGER reject_revocation_audit');
    store.setProjectPrivacyPolicy(project.id, revision, 'local-only');
    store.setProjectPrivacyPolicy(project.id, revision + 1, 'local-only');
    const count = store.db.prepare("SELECT COUNT(*) AS count FROM events WHERE scope_id=? AND type='remote.worker-revoked'").get(project.id);
    assert.equal(count?.count, 1);
  } finally { store.close(); }
});
