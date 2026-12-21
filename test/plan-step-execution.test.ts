import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { PlanStepExecution } from '../src/plan-step-execution.js';
import type { TaskPlan } from '../src/task-plan.js';

const step: TaskPlan['steps'][number] = { id: 'inspect', objective: 'Inspect', acceptance: 'Report', dependsOn: [],
  budget: { maxModelCalls: 2, maxToolCalls: 1 } };
const identity = { taskId: 'task-1', revision: 3, step, claimId: 'claim-1' };

test('step state owns messages, budgets and tool evidence independently', () => {
  const messages = [{ role: 'system', content: 'policy' }, { role: 'user', content: 'objective' }];
  const first = new PlanStepExecution(identity, messages);
  const second = new PlanStepExecution({ ...identity, step: { ...step, id: 'other' }, claimId: 'claim-2' }, messages);
  first.messages[0]!.content = 'changed'; first.messages.push({ role: 'tool', content: 'result' });
  assert.equal(second.messages[0]!.content, 'policy'); assert.equal(messages[0]!.content, 'policy');
  first.beginAttempt(4); assert.equal(first.admitProviderAttempt(4), true); assert.equal(first.admitProviderAttempt(4), true);
  assert.equal(first.admitProviderAttempt(4), false, 'Fallback attempts share the step budget.');
  first.consumeToolCall(); assert.throws(() => first.consumeToolCall(), /TASK_PLAN_TOOL_BUDGET/u);
  first.markToolSucceeded('browser.readPage'); first.markReminderSent();
  assert.equal(second.attempt, 0); assert.equal(second.providerAttempts, 0); assert.equal(second.reminderSent, false);
  assert.equal(second.toolSucceeded('browser.readPage'), false); assert.equal(first.toolSucceeded('browser.readPage'), true);
  first.addCheckedRead({ kind: 'workspace.readText', path: 'a.ts', sha256: 'a'.repeat(64) });
  const reads = first.checkedReadClaims(); reads[0]!.path = 'changed';
  assert.equal(first.checkedReadClaims()[0]?.path, 'a.ts'); assert.deepEqual(second.checkedReadClaims(), []);
});

test('step effect keys preserve existing durable format and separate identities', () => {
  const execution = new PlanStepExecution(identity, []);
  const expected = `task-1:${createHash('sha256').update(JSON.stringify([3, 'inspect', 'workspace.readText', 2, 0])).digest('hex')}`;
  assert.equal(execution.effectKey('workspace.readText', 2, 0), expected);
  assert.notEqual(execution.effectKey('workspace.readText', 2, 1), expected);
  assert.notEqual(new PlanStepExecution({ ...identity, revision: 4 }, []).effectKey('workspace.readText', 2, 0), expected);
  assert.throws(() => execution.effectKey('tool', -1, 0), /INVALID_PLAN_EFFECT_POSITION/u);
  assert.throws(() => new PlanStepExecution({ ...identity, revision: 0 }, []), /INVALID_PLAN_STEP_IDENTITY/u);
});

test('step evidence and attempts are bounded', () => {
  const execution = new PlanStepExecution(identity, []);
  execution.beginAttempt(1); assert.throws(() => execution.beginAttempt(1), /TASK_PLAN_STEP_LIMIT/u);
  for (let i = 0; i < 20; i++) execution.addCheckedRead({ kind: 'workspace.readText', path: `file-${i}`, sha256: 'a'.repeat(64) });
  execution.addCheckedRead({ kind: 'workspace.readText', path: 'file-0', sha256: 'a'.repeat(64) });
  assert.throws(() => execution.addCheckedRead({ kind: 'workspace.readText', path: 'extra', sha256: 'b'.repeat(64) }), /TASK_PLAN_EVIDENCE_LIMIT/u);
});
