import { randomUUID } from 'node:crypto';
import { claimReadyPlanBatch, type PlanBatchClaim } from './plan-batch-claims.js';
import { PlanStepExecution } from './plan-step-execution.js';
import { PlanStepSignal } from './plan-step-signal.js';
import { selectReadyPlanBatch, type PlanDispatchPolicy } from './plan-ready-batch.js';
import { matchesPlanWorkspaceCheck, planMilestoneEvidence, type TaskPlan } from './task-plan.js';
import { serializeSafeTelemetry } from './telemetry-secret-guard.js';
import type { PromptMessage } from './prompt-composition.js';
import type { Store } from './storage.js';
import type { WorkspaceReadClaim } from './task-contracts.js';

type Step = TaskPlan['steps'][number];
type Report = { text: string };
type Outcome = { claim: PlanBatchClaim; state: 'completed' | 'failed' | 'cancelled'; report?: Report; claims?: WorkspaceReadClaim[] };

export type ParallelPlanContext = { step: Step; execution: PlanStepExecution; signal: AbortSignal };
export type ParallelPlanOptions = {
  projectId: string; taskId: string; revision: number; leaseId: string;
  maxConcurrency: number; policies: ReadonlyMap<string, PlanDispatchPolicy>; signal: AbortSignal;
  messagesForStep: (step: Step) => readonly PromptMessage[];
  /** Recheck the authorized workspace immediately before publishing the batch.
   * Required whenever any step reports file claims. */
  readHash?: (path: string, signal: AbortSignal) => Promise<string>;
  /** Trusted executor. Reauthorize each tool dispatch, allow only read-only tools
   * for parallel policies, and independently verify reads before addCheckedRead.
   * The callback must honor cancellation and must not share mutable step context. */
  execute: (context: ParallelPlanContext) => Promise<Report>;
};

/** Check ownership under the same write lock as all claim transitions. A stale
 * worker cannot publish results or cancel a successor's claims. */
function finishBatch(store: Store, options: ParallelPlanOptions, outcomes: Outcome[]): void {
  const { projectId, taskId, revision, leaseId } = options;
  const db = store.db;
  db.exec('BEGIN IMMEDIATE');
  try {
    const assertFence = () => {
      const lease = db.prepare(`SELECT 1 FROM task_run_leases WHERE project_id=? AND task_id=? AND owner_id=?
        AND lease_id=? AND expires_at>?`).get(projectId, taskId, store.terminalSessionOwnerId, leaseId, new Date().toISOString());
      if (!lease) throw new Error('TASK_LEASE_LOST');
      if (store.getTask(projectId, taskId)?.state !== 'running') throw new Error('TASK_NOT_RUNNING');
      if (store.getTaskPlan(projectId, taskId)?.revision !== revision) throw new Error('TASK_PLAN_REVISION_CONFLICT');
    };
    assertFence();
    const update = db.prepare(`UPDATE task_plan_step_runs SET state=?,milestone_evidence_json=?,execution_evidence_json=?
      WHERE task_id=? AND plan_revision=? AND step_id=? AND claim_id=? AND state='running'`);
    const event = db.prepare('INSERT INTO events(id,scope_id,type,payload,created_at) VALUES(?,?,?,?,?)');
    const plan = store.getTaskPlan(projectId, taskId)!;
    for (const { claim, state, report, claims } of outcomes) {
      const step = plan.steps.find(item => item.id === claim.stepId);
      if (!step) throw new Error('TASK_PLAN_STEP_NOT_CLAIMED');
      const evidence = state === 'completed' && step.milestone && report
        ? planMilestoneEvidence(report.text, claims?.length ?? 0) : null;
      const executionEvidence = state === 'completed' && report
        ? store.serializePlanExecutionEvidence(projectId, taskId, { text: report.text, claims: claims ?? [] }) : null;
      const result = update.run(state, evidence ? JSON.stringify(evidence) : null, executionEvidence, taskId, revision, claim.stepId, claim.claimId);
      if (result.changes !== 1) throw new Error('TASK_PLAN_STEP_NOT_CLAIMED');
      event.run(randomUUID(), projectId, 'task.plan-step-finished', serializeSafeTelemetry({ taskId, revision, stepId: claim.stepId,
        state, ...(evidence ? { milestoneEvidence: evidence } : {}) }), new Date().toISOString());
    }
    assertFence();
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

/** Race even an uncooperative callback against cancellation. Its late result is
 * ignored and its rejection handled. Parallel callbacks must be read-only. */
async function runUntilAbort<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let onAbort: () => void = () => {};
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try { return await Promise.race([Promise.resolve().then(() => { signal.throwIfAborted(); return run(); }), aborted]); }
  finally { signal.removeEventListener('abort', onAbort); }
}

/** Execute one independent read-only batch. Serial/effectful work is left for
 * the serial executor. Completed claims are published together only after all
 * callbacks pass; interrupted leases are left to durable reconciliation. */
export async function executeParallelPlanBatch(store: Store, options: ParallelPlanOptions): Promise<PlanBatchClaim[]> {
  options.signal.throwIfAborted();
  const plan = store.getTaskPlanReadiness(options.projectId, options.taskId);
  if (!plan || plan.revision !== options.revision) throw new Error('TASK_PLAN_REVISION_CONFLICT');
  const policies = new Map<string, PlanDispatchPolicy>([...options.policies].map(([id, policy]) => [id,
    policy.mode === 'parallel-readonly' ? { mode: policy.mode, resources: [...policy.resources] } : { mode: policy.mode }]));
  const states = new Map(plan.steps.map(step => [step.id, plan.readiness.get(step.id)!]));
  // Readiness includes derived states. Supply persisted states to the selector.
  const persisted = new Map(plan.steps.map(step => {
    const state = states.get(step.id)!;
    return [step.id, state === 'ready' || state === 'waiting' || state === 'blocked' ? 'queued' as const : state] as const;
  }));
  const selected = selectReadyPlanBatch({ steps: plan.steps }, persisted, { maxConcurrency: options.maxConcurrency, policies, signal: options.signal });
  if (!selected.length || selected.some(id => policies.get(id)?.mode !== 'parallel-readonly')) return [];
  const claims = claimReadyPlanBatch(store, options.projectId, options.taskId, options.revision, options.leaseId,
    { maxConcurrency: options.maxConcurrency, policies, signal: options.signal, expectedFirstStepId: selected[0], requireIdle: true });
  const signals: PlanStepSignal[] = [];
  let failedClaim: string | undefined;
  try {
    if (claims.some(claim => policies.get(claim.stepId)?.mode !== 'parallel-readonly') ||
        claims.length !== selected.length || claims.some((claim, i) => claim.stepId !== selected[i])) {
      throw new Error('TASK_PLAN_DISPATCH_CHANGED');
    }
    const contexts = claims.map(claim => {
      const step = plan.steps.find(item => item.id === claim.stepId)!;
      const budget = new PlanStepSignal(options.signal, step.budget?.timeoutMs ?? 300_000);
      signals.push(budget);
      const execution = new PlanStepExecution({ taskId: options.taskId, revision: options.revision, step, claimId: claim.claimId }, options.messagesForStep(step));
      return { claim, step, budget, execution };
    });
    const outcomes = await Promise.all(contexts.map(async ({ claim, step, budget, execution }): Promise<Outcome> => {
      try {
        const report = await runUntilAbort(budget.signal, () => options.execute({ step, execution, signal: budget.signal }));
        budget.signal.throwIfAborted();
        if (!report || typeof report.text !== 'string' || !report.text.trim() || report.text.length > 4000) throw new Error('INVALID_PLAN_STEP_REPORT');
        if (step.acceptanceCheck?.kind === 'tool-succeeded' && !execution.toolSucceeded(step.acceptanceCheck.toolId)) {
          throw new Error('TASK_PLAN_ACCEPTANCE_CHECK_FAILED');
        }
        // The executor adds only independently rechecked reads. A report alone
        // cannot satisfy the expected path and digest.
        if (step.acceptanceCheck?.kind === 'workspace-file-sha256' &&
            !matchesPlanWorkspaceCheck(step.acceptanceCheck, execution.checkedReadClaims())) throw new Error('TASK_PLAN_ACCEPTANCE_CHECK_FAILED');
        return { claim, state: 'completed', report, claims: execution.checkedReadClaims() };
      } catch (error) {
        if (!failedClaim && !options.signal.aborted) failedClaim = claim.claimId;
        for (const sibling of signals) if (sibling !== budget) sibling.cancel(new Error('TASK_PLAN_SIBLING_FAILED'));
        throw error;
      }
    }));
    options.signal.throwIfAborted();
    // A sibling may finish much earlier than the rest of the batch. Revalidate
    // every distinct path after all workers settle and before unlocking dependants.
    const hashes = new Map<string, string>();
    for (const outcome of outcomes) for (const claim of outcome.claims ?? []) {
      const previous = hashes.get(claim.path);
      if (previous !== undefined && previous !== claim.sha256) throw new Error('TASK_PLAN_STEP_EVIDENCE_CHANGED');
      hashes.set(claim.path, claim.sha256);
    }
    if (hashes.size && !options.readHash) throw new Error('TASK_PLAN_WORKSPACE_VERIFIER_REQUIRED');
    for (const [path, hash] of hashes) {
      options.signal.throwIfAborted();
      if (await options.readHash!(path, options.signal) !== hash) throw new Error('TASK_PLAN_STEP_EVIDENCE_CHANGED');
    }
    options.signal.throwIfAborted();
    finishBatch(store, options, outcomes);
    return claims;
  } catch (error) {
    for (const signal of signals) signal.cancel(new Error('TASK_PLAN_SIBLING_FAILED'));
    try {
      finishBatch(store, options, claims.map(claim => ({ claim, state: claim.claimId === failedClaim ? 'failed' : 'cancelled' })));
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'TASK_PLAN_BATCH_CLEANUP_FAILED');
    }
    throw error;
  } finally { for (const signal of signals) signal.dispose(); }
}
