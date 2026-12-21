import { randomUUID } from 'node:crypto';
import type { Store } from './storage.js';
import { serializeSafeTelemetry } from './telemetry-secret-guard.js';
import { selectReadyPlanBatch, type ReadyPlanBatchOptions } from './plan-ready-batch.js';
import type { PlanStepState } from './task-plan.js';

export type PlanBatchClaim = { stepId: string; claimId: string };

/** Atomically reserve a policy-selected batch for the current task lease.
 * The caller supplies trusted execution policy, not model or API input. The
 * caller must use the same authorization policy for existing running steps and
 * recheck authorization before any tool dispatch. This function does not run work.
 */
export function claimReadyPlanBatch(store: Store, projectId: string, taskId: string, revision: number, leaseId: string,
  options: ReadyPlanBatchOptions & { expectedFirstStepId?: string; requireIdle?: boolean }): PlanBatchClaim[] {
  options.signal?.throwIfAborted();
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('TASK_PLAN_REVISION_CONFLICT');
  // Store's individual claim method owns its own transaction. This transaction
  // mirrors its guarded insert and event so every claim commits or rolls back together.
  store.db.exec('BEGIN IMMEDIATE');
  try {
    options.signal?.throwIfAborted();
    if (store.getTask(projectId, taskId)?.state !== 'running') throw new Error('TASK_NOT_RUNNING');
    const lease = store.db.prepare(`SELECT 1 FROM task_run_leases WHERE project_id=? AND task_id=? AND owner_id=?
      AND lease_id=? AND expires_at>?`);
    const assertLease = () => {
      if (!lease.get(projectId, taskId, store.terminalSessionOwnerId, leaseId, new Date().toISOString())) throw new Error('TASK_LEASE_LOST');
    };
    assertLease();
    const plan = store.getTaskPlan(projectId, taskId);
    if (!plan || plan.revision !== revision) throw new Error('TASK_PLAN_REVISION_CONFLICT');
    const rows = store.db.prepare(`SELECT step_id AS id,state FROM task_plan_step_runs WHERE task_id=? AND plan_revision=?`)
      .all(taskId, revision) as Array<{ id: string; state: PlanStepState }>;
    if (options.requireIdle && rows.some(row => row.state === 'running')) throw new Error('TASK_PLAN_BATCH_BUSY');
    const selected = selectReadyPlanBatch({ steps: plan.steps }, new Map(rows.map(row => [row.id, row.state])), options);
    if (options.expectedFirstStepId !== undefined && selected[0] !== options.expectedFirstStepId) {
      throw new Error('TASK_PLAN_STEP_NOT_READY');
    }
    const insert = store.db.prepare(`INSERT INTO task_plan_step_runs(task_id,plan_revision,step_id,claim_id,state) VALUES(?,?,?,?,'running')`);
    const event = store.db.prepare('INSERT INTO events(id,scope_id,type,payload,created_at) VALUES(?,?,?,?,?)');
    const claims: PlanBatchClaim[] = [];
    for (const stepId of selected) {
      options.signal?.throwIfAborted();
      const claimId = randomUUID();
      insert.run(taskId, revision, stepId, claimId);
      event.run(randomUUID(), projectId, 'task.plan-step-started', serializeSafeTelemetry({ taskId, revision, stepId }), new Date().toISOString());
      claims.push({ stepId, claimId });
    }
    options.signal?.throwIfAborted();
    assertLease();
    store.db.exec('COMMIT');
    return claims;
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
}
