import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/storage.js';
import { executeParallelPlanBatch, type ParallelPlanOptions } from '../src/parallel-plan-coordinator.js';
import { claimReadyPlanBatch } from '../src/plan-batch-claims.js';
import type { PlanDispatchPolicy } from '../src/plan-ready-batch.js';

function fixture(timeoutMs?: number, requireTool = false) {
  const store = new Store(':memory:', 'coordinator-owner', { recoverTerminalSessions: false });
  const project = store.createProject('Parallel');
  const task = store.createTask(project.id, 'Read independent sources');
  store.saveTaskPlan(project.id, task.id, 0, { steps: [
    { id: 'a', objective: 'Read A', acceptance: 'Read A', dependsOn: [], milestone: true,
      ...(timeoutMs ? { budget: { timeoutMs } } : {}),
      ...(requireTool ? { acceptanceCheck: { kind: 'tool-succeeded' as const, toolId: 'mcp.read' as const } } : {}) },
    { id: 'b', objective: 'Read B', acceptance: 'Read B', dependsOn: [] },
    { id: 'c', objective: 'Read C', acceptance: 'Read C', dependsOn: ['a', 'b'] },
  ] });
  const lease = store.claimTaskRunLease(project.id, task.id)!;
  const policies = new Map<string, PlanDispatchPolicy>(['a', 'b', 'c'].map(id => [id, { mode: 'parallel-readonly', resources: [id] }]));
  const controller = new AbortController();
  const options: ParallelPlanOptions = { projectId: project.id, taskId: task.id, revision: 1, leaseId: lease.leaseId,
    maxConcurrency: 2, policies, signal: controller.signal, messagesForStep: step => [{ role: 'user', content: step.id }],
    execute: async ({ step }) => ({ text: `Report ${step.id}` }) };
  const states = () => (store.db.prepare('SELECT step_id AS id,state FROM task_plan_step_runs WHERE task_id=? ORDER BY step_id')
    .all(task.id) as Array<{ id: string; state: string }>).map(row => [row.id, row.state]);
  return { store, project, task, options, controller, states };
}

test('runs independent steps with isolated contexts and publishes only after the batch succeeds', async () => {
  const f = fixture();
  const seen: string[] = [];
  try {
    const claims = await executeParallelPlanBatch(f.store, { ...f.options, async execute({ step, execution, signal }) {
      seen.push(step.id);
      assert.equal(execution.messages[0]?.content, step.id);
      execution.messages[0]!.content = 'private mutation';
      assert.equal(signal.aborted, false);
      await delay(step.id === 'a' ? 10 : 20);
      assert.deepEqual(f.states(), [['a', 'running'], ['b', 'running']]);
      return { text: `Report ${step.id}` };
    } });
    assert.deepEqual(seen, ['a', 'b']);
    assert.deepEqual(claims.map(claim => claim.stepId), ['a', 'b']);
    assert.deepEqual(f.states(), [['a', 'completed'], ['b', 'completed']]);
    assert.equal(f.store.getTaskPlanReadiness(f.project.id, f.task.id)?.milestones[0]?.evidence?.checkedFileClaims, 0);
    assert.deepEqual((await executeParallelPlanBatch(f.store, f.options)).map(claim => claim.stepId), ['c']);
  } finally { f.store.close(); }
});

test('failure cancels a hanging sibling and durably closes every claim', async () => {
  const f = fixture();
  let siblingSignal: AbortSignal | undefined;
  try {
    await assert.rejects(executeParallelPlanBatch(f.store, { ...f.options, async execute({ step, signal }) {
      if (step.id === 'a') { await delay(10); throw new Error('read failed'); }
      siblingSignal = signal;
      return new Promise(() => {});
    } }), /read failed/u);
    assert.equal(siblingSignal?.aborted, true);
    assert.equal(f.controller.signal.aborted, false);
    assert.deepEqual(f.states(), [['a', 'failed'], ['b', 'cancelled']]);
    assert.equal(f.store.getTaskPlanReadiness(f.project.id, f.task.id)?.readiness.get('c'), 'blocked');
  } finally { f.store.close(); }
});

test('batch rechecks earlier sibling file evidence before publishing or unlocking dependencies', async () => {
  const f = fixture();
  const root = mkdtempSync(join(tmpdir(), 'echa-batch-recheck-'));
  const file = join(root, 'source.txt');
  const hash = (text: string) => createHash('sha256').update(text).digest('hex');
  writeFileSync(file, 'original');
  try {
    await assert.rejects(executeParallelPlanBatch(f.store, { ...f.options,
      async execute({ step, execution }) {
        if (step.id === 'a') execution.addCheckedRead({ kind: 'workspace.readText', path: 'source.txt', sha256: hash('original') });
        else { await delay(10); writeFileSync(file, 'changed by another process'); }
        return { text: `Report ${step.id}` };
      },
      async readHash(path) { return hash(readFileSync(join(root, path), 'utf8')); }
    }), /TASK_PLAN_STEP_EVIDENCE_CHANGED/u);
    assert.deepEqual(f.states(), [['a', 'cancelled'], ['b', 'cancelled']]);
    assert.equal(f.store.getTaskPlanReadiness(f.project.id, f.task.id)?.readiness.get('c'), 'blocked');
  } finally { f.store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('batch requires a verifier for file claims and rejects conflicting sibling hashes', async () => {
  for (const conflicting of [false, true]) {
    const f = fixture();
    try {
      await assert.rejects(executeParallelPlanBatch(f.store, { ...f.options,
        async execute({ step, execution }) {
          execution.addCheckedRead({ kind: 'workspace.readText', path: 'same.txt', sha256: (conflicting && step.id === 'b' ? 'b' : 'a').repeat(64) });
          return { text: 'Report' };
        }
      }), conflicting ? /TASK_PLAN_STEP_EVIDENCE_CHANGED/u : /TASK_PLAN_WORKSPACE_VERIFIER_REQUIRED/u);
      assert.deepEqual(f.states(), [['a', 'cancelled'], ['b', 'cancelled']]);
    } finally { f.store.close(); }
  }
});

test('parent cancellation closes claims and a pre-aborted signal creates none', async () => {
  const f = fixture();
  try {
    const running = executeParallelPlanBatch(f.store, { ...f.options, async execute() { return new Promise(() => {}); } });
    await delay(5);
    f.controller.abort(new Error('user cancelled'));
    await assert.rejects(running, /user cancelled/u);
    assert.deepEqual(f.states(), [['a', 'cancelled'], ['b', 'cancelled']]);
    await assert.rejects(executeParallelPlanBatch(f.store, f.options), /user cancelled/u);
  } finally { f.store.close(); }
});

test('per-step deadline cancels siblings even when callbacks ignore their signal', async () => {
  const f = fixture(1000);
  try {
    await assert.rejects(executeParallelPlanBatch(f.store, { ...f.options,
      async execute() { return new Promise(() => {}); } }), /TASK_PLAN_TIME_BUDGET/u);
    assert.deepEqual(f.states(), [['a', 'failed'], ['b', 'cancelled']]);
  } finally { f.store.close(); }
});

test('lost lease cannot publish or clean up stale claims; reconciliation owns recovery', async () => {
  const f = fixture();
  try {
    await assert.rejects(executeParallelPlanBatch(f.store, { ...f.options, async execute({ step }) {
      if (step.id === 'a') f.store.db.prepare('UPDATE task_run_leases SET expires_at=? WHERE task_id=?')
        .run('2000-01-01T00:00:00.000Z', f.task.id);
      return { text: 'Finished' };
    } }), error => error instanceof AggregateError && error.errors.every((e: Error) => /TASK_LEASE_LOST/u.test(e.message)));
    assert.deepEqual(f.states(), [['a', 'running'], ['b', 'running']]);
    f.store.reconcileInterruptedExecution();
    assert.deepEqual(f.states(), [['a', 'failed'], ['b', 'failed']]);
  } finally { f.store.close(); }
});

test('serial policies remain with serial executor and concurrent coordinators cannot overlap', async () => {
  const f = fixture();
  try {
    assert.deepEqual(await executeParallelPlanBatch(f.store, { ...f.options, policies: new Map() }), []);
    assert.deepEqual(f.states(), []);
    const claims = claimReadyPlanBatch(f.store, f.project.id, f.task.id, 1, f.options.leaseId,
      { maxConcurrency: 1, policies: f.options.policies });
    assert.equal(claims.length, 1);
    await assert.rejects(executeParallelPlanBatch(f.store, f.options), /TASK_PLAN_BATCH_BUSY/u);
    assert.deepEqual(f.states(), [['a', 'running']]);
  } finally { f.store.close(); }
});

test('required tool evidence must be recorded by the executor before publication', async () => {
  const f = fixture(undefined, true);
  try {
    await assert.rejects(executeParallelPlanBatch(f.store, f.options), /TASK_PLAN_ACCEPTANCE_CHECK_FAILED/u);
    assert.deepEqual(f.states(), [['a', 'failed'], ['b', 'cancelled']]);
  } finally { f.store.close(); }
  const accepted = fixture(undefined, true);
  try {
    await executeParallelPlanBatch(accepted.store, { ...accepted.options, async execute({ step, execution }) {
      if (step.id === 'a') execution.markToolSucceeded('mcp.read');
      return { text: 'Verified by executor' };
    } });
    assert.deepEqual(accepted.states(), [['a', 'completed'], ['b', 'completed']]);
  } finally { accepted.store.close(); }
});

test('a persistence failure rolls back every completion and cleanup event together', async () => {
  const f = fixture();
  try {
    f.store.db.exec(`CREATE TEMP TRIGGER reject_finish BEFORE INSERT ON events
      WHEN NEW.type='task.plan-step-finished' AND json_extract(NEW.payload,'$.stepId')='b'
      BEGIN SELECT RAISE(ABORT,'finish failed'); END`);
    await assert.rejects(executeParallelPlanBatch(f.store, f.options), error =>
      error instanceof AggregateError && error.errors.every((e: Error) => /finish failed/u.test(e.message)));
    assert.deepEqual(f.states(), [['a', 'running'], ['b', 'running']]);
    assert.equal(f.store.events(f.project.id).filter(event => event.type === 'task.plan-step-finished').length, 0);
  } finally { f.store.close(); }
});
