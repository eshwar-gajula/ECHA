import { classifyPlanSteps, validateTaskPlan, type PlanStepState, type TaskPlan } from './task-plan.js';

/** Supplied by the execution policy after authorizing the step's tools. Never infer
 * read-only access from a model's objective, specialist role or plan text. */
export type PlanDispatchPolicy = { mode: 'serial' } | {
  mode: 'parallel-readonly';
  /** Exclusive named resources, such as a browser session or workspace snapshot. */
  resources: readonly string[];
};

export type ReadyPlanBatchOptions = {
  maxConcurrency: number;
  policies: ReadonlyMap<string, PlanDispatchPolicy>;
  signal?: AbortSignal;
};

/** Select additional ready steps in deterministic plan order. This is a proposal
 * only. The caller must recheck revision, authorization and durable claims at dispatch.
 * Steps without an explicit read-only policy, including all effectful steps, run alone.
 */
export function selectReadyPlanBatch(plan: TaskPlan, states: ReadonlyMap<string, PlanStepState>,
  options: ReadyPlanBatchOptions): string[] {
  if (!Number.isSafeInteger(options.maxConcurrency) || options.maxConcurrency < 1 || options.maxConcurrency > 4) {
    throw new Error('INVALID_PLAN_CONCURRENCY');
  }
  const steps = validateTaskPlan(plan);
  const ids = new Set(steps.map(step => step.id));
  const validStates = new Set<PlanStepState>(['queued', 'running', 'completed', 'failed', 'cancelled']);
  for (const [id, state] of states) {
    if (!ids.has(id) || !validStates.has(state)) throw new Error('INVALID_PLAN_DISPATCH_STATE');
  }
  for (const [id, policy] of options.policies) {
    if (!ids.has(id) || !policy || (policy.mode !== 'serial' && policy.mode !== 'parallel-readonly')) {
      throw new Error('INVALID_PLAN_DISPATCH_POLICY');
    }
    if (policy.mode === 'parallel-readonly' && (!Array.isArray(policy.resources) || policy.resources.length > 32 ||
      new Set(policy.resources).size !== policy.resources.length || policy.resources.some(resource =>
        typeof resource !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,127}$/u.test(resource)))) {
      throw new Error('INVALID_PLAN_DISPATCH_POLICY');
    }
  }
  if (options.signal?.aborted) return [];
  const readiness = classifyPlanSteps({ steps }, states);
  const active = steps.filter(step => states.get(step.id) === 'running');
  if (active.some(step => step.dependsOn.some(id => states.get(id) !== 'completed'))) {
    throw new Error('INVALID_PLAN_DISPATCH_STATE');
  }
  if (active.length >= options.maxConcurrency) return [];
  const occupied = new Set<string>();
  for (const step of active) {
    const policy = options.policies.get(step.id);
    if (policy?.mode !== 'parallel-readonly') return [];
    for (const resource of policy.resources) {
      if (occupied.has(resource)) throw new Error('INVALID_PLAN_DISPATCH_STATE');
      occupied.add(resource);
    }
  }
  const selected: string[] = [];
  for (const step of steps) {
    if (readiness.get(step.id) !== 'ready') continue;
    const policy = options.policies.get(step.id);
    if (policy?.mode !== 'parallel-readonly') {
      // Preserve plan order and let active work drain before serial work starts.
      if (!active.length && !selected.length) return [step.id];
      break;
    }
    if (policy.resources.some(resource => occupied.has(resource))) continue;
    selected.push(step.id);
    for (const resource of policy.resources) occupied.add(resource);
    if (active.length + selected.length >= options.maxConcurrency) break;
  }
  return selected;
}
