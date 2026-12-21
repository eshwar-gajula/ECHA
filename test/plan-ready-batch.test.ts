import assert from 'node:assert/strict';
import test from 'node:test';
import { selectReadyPlanBatch, type PlanDispatchPolicy } from '../src/plan-ready-batch.js';
import type { PlanStepState, TaskPlan } from '../src/task-plan.js';

const step = (id: string, ...dependsOn: string[]) => ({ id, objective: `Do ${id}`, acceptance: `Check ${id}`, dependsOn });
const plan: TaskPlan = { steps: [step('finish', 'left', 'right'), step('left', 'start'), step('right', 'start'), step('start'), step('audit')] };
const read = (...resources: string[]): PlanDispatchPolicy => ({ mode: 'parallel-readonly', resources });
const policies = new Map<string, PlanDispatchPolicy>([
  ['start', read('source')], ['left', read('source')], ['right', read('browser')], ['finish', read()], ['audit', read('source')]
]);
const states = (...entries: Array<[string, PlanStepState]>) => new Map(entries);

test('ready batches respect DAG dependencies, stable topological order and concurrency', () => {
  assert.deepEqual(selectReadyPlanBatch(plan, states(), { policies, maxConcurrency: 2 }), ['start']);
  const started = states(['start', 'completed']);
  assert.deepEqual(selectReadyPlanBatch(plan, started, { policies, maxConcurrency: 2 }), ['left', 'right']);
  assert.deepEqual(selectReadyPlanBatch(plan, started, { policies, maxConcurrency: 1 }), ['left']);
  assert.deepEqual(selectReadyPlanBatch(plan, states(['start', 'failed']), { policies, maxConcurrency: 2 }), ['audit']);
  assert.deepEqual(selectReadyPlanBatch(plan, states(['start', 'completed'], ['left', 'completed'], ['right', 'completed']),
    { policies, maxConcurrency: 2 }), ['finish', 'audit']);
});

test('active work occupies capacity and exclusive resources; serial steps drain before dispatch', () => {
  const active = states(['start', 'completed'], ['left', 'running']);
  assert.deepEqual(selectReadyPlanBatch(plan, active, { policies, maxConcurrency: 3 }), ['right']);
  assert.deepEqual(selectReadyPlanBatch(plan, active, { policies, maxConcurrency: 1 }), []);
  const serial = new Map(policies); serial.delete('right');
  assert.deepEqual(selectReadyPlanBatch(plan, active, { policies: serial, maxConcurrency: 3 }), []);
  assert.deepEqual(selectReadyPlanBatch(plan, states(['start', 'completed'], ['left', 'completed']),
    { policies: serial, maxConcurrency: 3 }), ['right'], 'Unspecified policies run alone.');
  const effectful = new Map(policies); effectful.set('start', { mode: 'serial' });
  assert.deepEqual(selectReadyPlanBatch(plan, states(), { policies: effectful, maxConcurrency: 4 }), ['start']);
  assert.deepEqual(selectReadyPlanBatch(plan, states(['start', 'running']), { policies: effectful, maxConcurrency: 4 }), []);
});

test('cancellation and invalid state fail closed without dispatching', () => {
  const controller = new AbortController(); controller.abort();
  assert.deepEqual(selectReadyPlanBatch(plan, states(), { policies, maxConcurrency: 2, signal: controller.signal }), []);
  assert.throws(() => selectReadyPlanBatch(plan, states(), { policies, maxConcurrency: 5 }), /INVALID_PLAN_CONCURRENCY/u);
  assert.throws(() => selectReadyPlanBatch(plan, states(['left', 'running']), { policies, maxConcurrency: 2 }), /INVALID_PLAN_DISPATCH_STATE/u);
  assert.throws(() => selectReadyPlanBatch(plan, states(['unknown', 'completed']), { policies, maxConcurrency: 2 }), /INVALID_PLAN_DISPATCH_STATE/u);
  const bad = new Map(policies); bad.set('start', read('shared', 'shared'));
  assert.throws(() => selectReadyPlanBatch(plan, states(), { policies: bad, maxConcurrency: 2 }), /INVALID_PLAN_DISPATCH_POLICY/u);
  const conflicting = new Map(policies); conflicting.set('right', read('source'));
  assert.throws(() => selectReadyPlanBatch(plan, states(['start', 'completed'], ['left', 'running'], ['right', 'running']),
    { policies: conflicting, maxConcurrency: 3 }), /INVALID_PLAN_DISPATCH_STATE/u);
  assert.throws(() => selectReadyPlanBatch({ steps: [step('a', 'b'), step('b', 'a')] }, states(),
    { policies: new Map(), maxConcurrency: 2 }), /CYCLIC_TASK_PLAN/u);
});
