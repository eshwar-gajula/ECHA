import { Type, type Static } from 'typebox';
import { createHash } from 'node:crypto';
import { Value } from 'typebox/value';
import { specialistRoleSchema } from './specialists.js';
import { isPrivateWorkspacePath } from './workspace-policy.js';

const stepId = Type.String({ pattern: '^[a-zA-Z][a-zA-Z0-9_-]{0,63}$' });
const stepSchema = Type.Object({
  id: stepId,
  objective: Type.String({ minLength: 1, maxLength: 1000, pattern: '\\S' }),
  acceptance: Type.String({ minLength: 1, maxLength: 1000, pattern: '\\S' }),
  specialist: Type.Optional(specialistRoleSchema),
  milestone: Type.Optional(Type.Boolean()),
  parallelReadOnly: Type.Optional(Type.Boolean()),
  dependsOn: Type.Array(stepId, { uniqueItems: true, maxItems: 32 }),
  acceptanceCheck: Type.Optional(Type.Union([Type.Object({
    kind: Type.Literal('tool-succeeded'),
    toolId: Type.Union([Type.Literal('mcp.read'), Type.Literal('skill.loadResources'), Type.Literal('browser.readPage'), Type.Literal('browser.readAccessibilityTree'), Type.Literal('browser.analyzeScreenshotLocally')])
  }, { additionalProperties: false }), Type.Object({
    kind: Type.Literal('workspace-file-sha256'),
    path: Type.String({ minLength: 1, maxLength: 1000, pattern: '^[^\\\\:\\x00-\\x1f\\x7f]+$' }),
    sha256: Type.String({ pattern: '^[a-fA-F0-9]{64}$' })
  }, { additionalProperties: false })])),
  budget: Type.Optional(Type.Object({
    maxModelCalls: Type.Optional(Type.Integer({ minimum: 1, maximum: 12 })),
    maxToolCalls: Type.Optional(Type.Integer({ minimum: 1, maximum: 64 })),
    timeoutMs: Type.Optional(Type.Integer({ minimum: 1000, maximum: 300_000 }))
  }, { additionalProperties: false, minProperties: 1 }))
}, { additionalProperties: false });
export const taskPlanSchema = Type.Object({
  steps: Type.Array(stepSchema, { minItems: 1, maxItems: 32 })
}, { additionalProperties: false });
export const taskPlanUpdateSchema = Type.Object({
  revision: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER - 1 }),
  steps: taskPlanSchema.properties.steps,
  reuseCompletedStepIds: Type.Optional(Type.Array(stepId, { uniqueItems: true, maxItems: 32 }))
}, { additionalProperties: false });

export type TaskPlan = Static<typeof taskPlanSchema>;
/** A file check is satisfied only by a matching independently revalidated read claim. */
export function matchesPlanWorkspaceCheck(check: Extract<NonNullable<TaskPlan['steps'][number]['acceptanceCheck']>, { kind: 'workspace-file-sha256' }>,
  claims: readonly { kind: string; path: string; sha256: string }[]): boolean {
  return claims.some(claim => claim.kind === 'workspace.readText' && claim.path.replaceAll('\\', '/') === check.path &&
    claim.sha256.toLowerCase() === check.sha256.toLowerCase());
}
export type PlanStepState = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type PlanStepReadiness = PlanStepState | 'ready' | 'waiting' | 'blocked';
export type PlanMilestoneEvidence = { reportSha256: string; checkedFileClaims: number };
export type PlanMilestone = { stepId: string; state: PlanStepReadiness; evidence: PlanMilestoneEvidence | null; reusedFromRevision?: number };

/** The digest identifies the model's report. It does not establish factual correctness. */
export function planMilestoneEvidence(report: string, checkedFileClaims: number): PlanMilestoneEvidence {
  if (typeof report !== 'string' || !report.trim() || report.length > 4000 ||
    !Number.isSafeInteger(checkedFileClaims) || checkedFileClaims < 0 || checkedFileClaims > 20) {
    throw new Error('INVALID_PLAN_MILESTONE_EVIDENCE');
  }
  return { reportSha256: createHash('sha256').update(report, 'utf8').digest('hex'), checkedFileClaims };
}

/** Returns a deterministic topological ordering or rejects the plan before any step can run. */
export function validateTaskPlan(value: unknown): TaskPlan['steps'] {
  if (!Value.Check(taskPlanSchema, value)) throw new Error('INVALID_TASK_PLAN');
  const byId = new Map(value.steps.map(step => [step.id, step]));
  if (byId.size !== value.steps.length) throw new Error('DUPLICATE_PLAN_STEP');
  if (value.steps.some(step => step.parallelReadOnly && step.acceptanceCheck?.kind === 'tool-succeeded')) throw new Error('INVALID_PARALLEL_PLAN_CHECK');
  for (const step of value.steps) {
    const check = step.acceptanceCheck;
    if (check?.kind === 'workspace-file-sha256' && (isPrivateWorkspacePath(check.path) ||
      check.path.split('/').some(part => !part || part === '.' || part === '..'))) throw new Error('INVALID_TASK_PLAN');
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const ordered: TaskPlan['steps'] = [];
  const visit = (id: string): void => {
    if (visiting.has(id)) throw new Error('CYCLIC_TASK_PLAN');
    if (visited.has(id)) return;
    const step = byId.get(id);
    if (!step) throw new Error('UNKNOWN_PLAN_DEPENDENCY');
    visiting.add(id);
    for (const dependency of step.dependsOn) visit(dependency);
    visiting.delete(id);
    visited.add(id);
    ordered.push(step);
  };
  for (const step of value.steps) visit(step.id);
  return ordered;
}

export function classifyPlanSteps(plan: TaskPlan, states: ReadonlyMap<string, PlanStepState>): Map<string, PlanStepReadiness> {
  const readiness = new Map<string, PlanStepReadiness>();
  for (const step of validateTaskPlan(plan)) {
    const state = states.get(step.id) ?? 'queued';
    const dependencies = step.dependsOn.map(id => readiness.get(id));
    const blocked = dependencies.some(dependency => dependency === 'failed' || dependency === 'cancelled' || dependency === 'blocked');
    readiness.set(step.id, state !== 'queued' ? state :
      blocked ? 'blocked' : dependencies.every(dependency => dependency === 'completed') ? 'ready' : 'waiting');
  }
  return readiness;
}
