import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { PlanStepSignal } from '../src/plan-step-signal.js';

test('parent cancellation propagates the exact reason to all live steps', () => {
  const parent = new AbortController();
  const first = new PlanStepSignal(parent.signal, 1000);
  const second = new PlanStepSignal(parent.signal, 1000);
  const reason = new Error('user stopped task');
  try {
    parent.abort(reason);
    assert.equal(first.signal.reason, reason); assert.equal(second.signal.reason, reason);
    assert.equal(first.deadlineExpired, false); assert.equal(second.deadlineExpired, false);
    const late = new PlanStepSignal(parent.signal, 1000);
    assert.equal(late.signal.reason, reason); late.dispose();
  } finally { first.dispose(); second.dispose(); }
});

test('step timeout and cancellation do not affect parent or sibling', async () => {
  const parent = new AbortController();
  const first = new PlanStepSignal(parent.signal, 20);
  const second = new PlanStepSignal(parent.signal, 1000);
  const third = new PlanStepSignal(parent.signal, 1000);
  try {
    await delay(60);
    assert.equal(first.signal.aborted, true); assert.equal(first.deadlineExpired, true);
    assert.match(String(first.signal.reason), /TASK_PLAN_TIME_BUDGET/u);
    second.cancel(new Error('sibling failed'));
    assert.match(String(second.signal.reason), /sibling failed/u); assert.equal(second.deadlineExpired, false);
    assert.equal(third.signal.aborted, false); assert.equal(parent.signal.aborted, false);
  } finally { first.dispose(); second.dispose(); third.dispose(); }
});

test('dispose releases deadline and parent listener without aborting completed work', async () => {
  const parent = new AbortController();
  const step = new PlanStepSignal(parent.signal, 20);
  step.dispose(); step.dispose(); step.cancel();
  parent.abort(new Error('later task cancellation'));
  await delay(60);
  assert.equal(step.signal.aborted, false); assert.equal(step.deadlineExpired, false);
  for (const value of [0, -1, 300001, 1.5, NaN]) assert.throws(() => new PlanStepSignal(parent.signal, value), /INVALID_PLAN_TIME_BUDGET/u);
});
