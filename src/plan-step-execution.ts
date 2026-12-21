import { createHash } from 'node:crypto';
import type { PromptMessage } from './prompt-composition.js';
import type { TaskPlan } from './task-plan.js';
import type { WorkspaceReadClaim } from './task-contracts.js';

type Step = TaskPlan['steps'][number];
type Identity = { taskId: string; revision: number; step: Step; claimId: string };

/** Mutable state owned by one claimed step. Task-wide authorization, leases,
 * cancellation and final evidence verification remain the executor's responsibility.
 */
export class PlanStepExecution {
  readonly identity: Readonly<{ taskId: string; revision: number; stepId: string; claimId: string }>;
  readonly messages: PromptMessage[];
  private attempts = 0;
  private providerCalls = 0;
  private toolCalls = 0;
  private reminded = false;
  private readonly successfulTools = new Set<string>();
  private readonly checkedReads = new Map<string, WorkspaceReadClaim>();

  constructor(identity: Identity, messages: readonly PromptMessage[]) {
    if (!identity.taskId || !identity.claimId || !Number.isSafeInteger(identity.revision) || identity.revision < 1 || !identity.step.id) {
      throw new Error('INVALID_PLAN_STEP_IDENTITY');
    }
    this.identity = Object.freeze({ taskId: identity.taskId, revision: identity.revision, stepId: identity.step.id, claimId: identity.claimId });
    this.messages = messages.map(message => ({ ...message }));
    this.budget = Object.freeze({ ...identity.step.budget });
  }

  private readonly budget: Readonly<NonNullable<Step['budget']>>;
  get attempt(): number { return this.attempts; }
  get providerAttempts(): number { return this.providerCalls; }
  get reminderSent(): boolean { return this.reminded; }
  markReminderSent(): void { this.reminded = true; }
  resetReminderAfterProgress(): void { this.reminded = false; }
  beginAttempt(limit: number): void {
    if (!Number.isSafeInteger(limit) || limit < 1 || this.attempts >= limit) throw new Error('TASK_PLAN_STEP_LIMIT');
    this.attempts++;
  }
  /** Called for every provider attempt, including retries and fallbacks. */
  admitProviderAttempt(limit: number): boolean {
    if (!Number.isSafeInteger(limit) || limit < 1 || this.attempts > limit || this.providerCalls >= Math.min(this.budget.maxModelCalls ?? limit, limit)) return false;
    this.providerCalls++;
    return true;
  }
  consumeToolCall(): void {
    if (this.toolCalls >= (this.budget.maxToolCalls ?? 64)) throw new Error('TASK_PLAN_TOOL_BUDGET');
    this.toolCalls++;
  }
  markToolSucceeded(tool: string): void { this.successfulTools.add(tool); }
  toolSucceeded(tool: string): boolean { return this.successfulTools.has(tool); }

  /** Only call after the executor independently rechecks the file hash. */
  addCheckedRead(claim: WorkspaceReadClaim): void {
    const key = `workspace.readText ${claim.path} sha256=${claim.sha256}`;
    if (!this.checkedReads.has(key) && this.checkedReads.size >= 20) throw new Error('TASK_PLAN_EVIDENCE_LIMIT');
    this.checkedReads.set(key, { ...claim });
  }
  checkedReadClaims(): WorkspaceReadClaim[] { return [...this.checkedReads.values()].map(claim => ({ ...claim })); }

  /** Match the existing durable idempotency-key format across restarts. */
  effectKey(tool: string, turn: number, callIndex: number): string {
    if (!Number.isSafeInteger(turn) || turn < 0 || !Number.isSafeInteger(callIndex) || callIndex < 0) throw new Error('INVALID_PLAN_EFFECT_POSITION');
    const { taskId, revision, stepId } = this.identity;
    return `${taskId}:${createHash('sha256').update(JSON.stringify([revision, stepId, tool, turn, callIndex])).digest('hex')}`;
  }
}
