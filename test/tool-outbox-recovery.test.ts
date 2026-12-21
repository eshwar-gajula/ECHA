import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store } from '../src/storage.js';

test('recovery distinguishes never-dispatched intents, attempted effects and legacy records', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-outbox-recovery-'));
  const path = join(directory, 'store.db');
  let store = new Store(path, 'owner');
  try {
    const project = store.createProject('Recovery');
    const task = store.createTask(project.id, 'Recover');
    const pending = store.claimToolEffect(project.id, task.id, 'external.write', 'hash', 'pending');
    const dispatched = store.claimToolEffect(project.id, task.id, 'external.write', 'hash', 'dispatched');
    assert.ok(store.claimToolEffectOutboxDispatch(dispatched.id, 'worker'));
    const legacy = store.claimToolEffect(project.id, task.id, 'legacy.action', 'hash', 'legacy', false);
    store.close(); store = new Store(path, 'recovery');
    assert.equal(store.reconcilePendingEffects(), 2);
    assert.equal(store.getToolEffect(task.id, 'pending'), undefined);
    assert.equal(store.claimToolEffectOutboxDispatch(pending.id, 'late-worker'), undefined);
    assert.equal(store.getToolEffect(task.id, 'dispatched')?.state, 'uncertain');
    assert.equal(store.getToolEffect(task.id, 'legacy')?.state, 'uncertain');
    assert.equal(store.getToolEffectOutbox(dispatched.id)?.state, 'uncertain');
    assert.equal(store.getToolEffectOutbox(legacy.id), undefined);
    assert.equal(store.events(project.id).filter(e => e.type === 'tool.uncertain').length, 2);
    assert.ok(store.events(project.id).some(e => e.type === 'tool.finished' && e.payload.notDispatched === true));
    assert.equal(store.reconcilePendingEffects(), 0);
    const retry = store.claimToolEffect(project.id, task.id, 'external.write', 'hash', 'pending');
    assert.notEqual(retry.id, pending.id);
    assert.equal(store.getToolEffectOutbox(retry.id)?.deliveryAttempts, 0);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('reconciliation respects live task leases and quarantines inconsistent attempted pending rows', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Leased'), task = store.createTask(project.id, 'Work');
    const lease = store.claimNextTaskLease(project.id)!;
    const effect = store.claimToolEffect(project.id, task.id, 'external.write', 'hash', 'one');
    assert.equal(store.reconcilePendingEffects(), 0);
    assert.equal(store.getToolEffect(task.id, 'one')?.state, 'pending');
    store.db.prepare('UPDATE task_run_leases SET expires_at=? WHERE task_id=?').run('2000-01-01T00:00:00.000Z', task.id);
    store.db.prepare('UPDATE tool_effect_outbox SET delivery_attempts=1 WHERE effect_id=?').run(effect.id);
    assert.equal(store.reconcilePendingEffects(), 1);
    assert.equal(store.getToolEffect(task.id, 'one')?.state, 'uncertain');
    assert.equal(store.renewTaskRunLease(project.id, task.id, lease.leaseId), false);
  } finally { store.close(); }
});
