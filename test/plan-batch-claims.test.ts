import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { Store } from '../src/storage.js';
import { claimReadyPlanBatch } from '../src/plan-batch-claims.js';
import type { PlanDispatchPolicy } from '../src/plan-ready-batch.js';

const steps = ['a', 'b', 'c'].map(id => ({ id, objective: `Read ${id}`, acceptance: 'Read evidence', dependsOn: [] }));
const policies = new Map<string, PlanDispatchPolicy>(steps.map(step => [step.id, { mode: 'parallel-readonly', resources: [step.id] }]));
const options = { maxConcurrency: 2, policies };

function fixture(path = ':memory:') {
  const store = new Store(path, 'plan-owner', { recoverTerminalSessions: false });
  const project = store.createProject('Plan batch');
  const task = store.createTask(project.id, 'Read in parallel');
  store.saveTaskPlan(project.id, task.id, 0, { steps });
  const lease = store.claimTaskRunLease(project.id, task.id); assert.ok(lease);
  return { store, project, task, lease };
}

test('claims bounded batches with durable events and rejects stale revision, owner and scope', () => {
  const { store, project, task, lease } = fixture();
  try {
    assert.throws(() => claimReadyPlanBatch(store, project.id, task.id, 2, lease.leaseId, options), /TASK_PLAN_REVISION_CONFLICT/u);
    assert.throws(() => claimReadyPlanBatch(store, project.id, task.id, 1, 'wrong', options), /TASK_LEASE_LOST/u);
    const other = store.createProject('Other');
    assert.throws(() => claimReadyPlanBatch(store, other.id, task.id, 1, lease.leaseId, options), /TASK_NOT_RUNNING/u);
    assert.throws(() => claimReadyPlanBatch(store, project.id, task.id, 1, lease.leaseId,
      { ...options, expectedFirstStepId: 'b' }), /TASK_PLAN_STEP_NOT_READY/u);
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('a'), 'ready');
    const claims = claimReadyPlanBatch(store, project.id, task.id, 1, lease.leaseId, options);
    assert.deepEqual(claims.map(claim => claim.stepId), ['a', 'b']);
    assert.notEqual(claims[0]!.claimId, claims[1]!.claimId);
    assert.deepEqual(claimReadyPlanBatch(store, project.id, task.id, 1, lease.leaseId, options), []);
    assert.equal(store.events(project.id).filter(event => event.type === 'task.plan-step-started').length, 2);
    store.finishTaskPlanStep(project.id, task.id, claims[0]!.claimId, 'completed');
    assert.deepEqual(claimReadyPlanBatch(store, project.id, task.id, 1, lease.leaseId, options).map(claim => claim.stepId), ['c']);
    store.db.prepare('UPDATE task_run_leases SET expires_at=? WHERE task_id=?').run('2000-01-01T00:00:00.000Z', task.id);
    assert.throws(() => claimReadyPlanBatch(store, project.id, task.id, 1, lease.leaseId, options), /TASK_LEASE_LOST/u);
  } finally { store.close(); }
});

test('a failed insert or cancellation rolls back every claim and event', () => {
  const { store, project, task, lease } = fixture();
  try {
    store.db.exec(`CREATE TEMP TRIGGER fail_batch BEFORE INSERT ON task_plan_step_runs WHEN NEW.step_id='b'
      BEGIN SELECT RAISE(ABORT,'fixture failure'); END`);
    assert.throws(() => claimReadyPlanBatch(store, project.id, task.id, 1, lease.leaseId, options), /fixture failure/u);
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('a'), 'ready');
    assert.equal(store.events(project.id).filter(event => event.type === 'task.plan-step-started').length, 0);
    store.db.exec('DROP TRIGGER fail_batch');
    const controller = new AbortController();
    store.db.function('abort_batch', () => { controller.abort(new Error('cancel-batch')); return 0; });
    store.db.exec(`CREATE TEMP TRIGGER cancel_batch AFTER INSERT ON task_plan_step_runs WHEN NEW.step_id='a'
      BEGIN SELECT abort_batch(); END`);
    assert.throws(() => claimReadyPlanBatch(store, project.id, task.id, 1, lease.leaseId, { ...options, signal: controller.signal }), /cancel-batch/u);
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('a'), 'ready');
    assert.equal(store.events(project.id).filter(event => event.type === 'task.plan-step-started').length, 0);
    assert.throws(() => claimReadyPlanBatch(store, project.id, task.id, 1, lease.leaseId, { ...options, signal: controller.signal }), /cancel-batch/u);
  } finally { store.close(); }
});

test('claims serialize behind an independent SQLite writer and reject a different owner', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-batch-claims-'));
  const path = join(directory, 'store.db');
  const { store, project, task, lease } = fixture(path);
  const observer = new Store(path, 'other-owner', { recoverTerminalSessions: false });
  const worker = new Worker(`const { parentPort, workerData } = require('node:worker_threads');
    const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(workerData);
    db.exec('BEGIN IMMEDIATE'); parentPort.postMessage('locked');
    setTimeout(() => { db.exec('COMMIT'); db.close(); }, 150);`, { eval: true, workerData: path });
  try {
    await new Promise<void>((resolve, reject) => { worker.once('message', () => resolve()); worker.once('error', reject); });
    assert.throws(() => claimReadyPlanBatch(observer, project.id, task.id, 1, lease.leaseId, options), /TASK_LEASE_LOST/u);
    assert.deepEqual(claimReadyPlanBatch(store, project.id, task.id, 1, lease.leaseId, options).map(claim => claim.stepId), ['a', 'b']);
    assert.deepEqual(claimReadyPlanBatch(store, project.id, task.id, 1, lease.leaseId, options), []);
  } finally {
    await worker.terminate(); observer.close(); store.close(); rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
