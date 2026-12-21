import { randomBytes as fixtureRandomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyPlanSteps, planMilestoneEvidence, validateTaskPlan, type PlanStepState } from '../src/task-plan.js';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';

const step = (id: string, dependsOn: string[] = []) => ({ id, dependsOn, objective: id, acceptance: 'Verify the result' });

test('schema 68 migration preserves existing plan runs and supports milestone metadata', () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-plan-migration-'));
  const path = join(dir, 'plan.db');
  const old = new Store(path);
  const project = old.createProject('Migration');
  const task = old.createTask(project.id, 'Existing plan');
  old.saveTaskPlan(project.id, task.id, 0, { steps: [step('old')] });
  old.transitionTask(project.id, task.id, task.revision, 'running');
  old.finishTaskPlanStep(project.id, task.id, old.claimTaskPlanStep(project.id, task.id, 1, 'old'), 'completed');
  old.db.exec('ALTER TABLE task_plan_step_runs DROP COLUMN milestone_evidence_json; ALTER TABLE task_plan_step_runs DROP COLUMN reused_from_revision; PRAGMA user_version=68');
  old.close();
  const migrated = new Store(path);
  try {
    assert.equal(Number(migrated.db.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION);
    assert.equal(migrated.getTaskPlanReadiness(project.id, task.id)?.readiness.get('old'), 'completed');
    assert.deepEqual(migrated.getTaskPlanReadiness(project.id, task.id)?.milestones, []);
  } finally { migrated.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('milestone reports are bounded, revision-scoped, reusable and never exposed as raw text', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Milestone project');
  const other = store.createProject('Other');
  const task = store.createTask(project.id, 'Complete milestones');
  const requestToken = fixtureRandomBytes(32).toString('hex');
  const app = createApi(store, requestToken);
  const headers = { authorization: `Bearer ${requestToken}`, 'content-type': 'application/json' };
  const url = `/v1/projects/${project.id}/tasks/${task.id}/plan`;
  const steps = [{ ...step('first'), milestone: true }, { ...step('last', ['first']) }];
  try {
    assert.throws(() => planMilestoneEvidence('', 0), /INVALID_PLAN_MILESTONE_EVIDENCE/);
    assert.throws(() => planMilestoneEvidence('report', 21), /INVALID_PLAN_MILESTONE_EVIDENCE/);
    assert.throws(() => validateTaskPlan({ steps: [{ ...step('bad'), milestone: 'yes' }] }), /INVALID_TASK_PLAN/);
    const saved = await app.request(url, { method: 'PUT', headers, body: JSON.stringify({ revision: 0, steps }) });
    assert.equal(saved.status, 200);
    assert.deepEqual((await saved.json()).milestones, [{ stepId: 'first', state: 'ready', evidence: null }]);
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const claim = store.claimTaskPlanStep(project.id, task.id, 1, 'first');
    const report = 'Sensitive model report for review';
    store.finishTaskPlanStep(project.id, task.id, claim, 'completed', { text: report, checkedFileClaims: 2 });
    const result = await (await app.request(url, { headers })).json();
    assert.deepEqual(result.milestones, [{ stepId: 'first', state: 'completed', evidence: planMilestoneEvidence(report, 2) }]);
    assert.doesNotMatch(JSON.stringify(result), /Sensitive model report/);
    assert.equal((await app.request(`/v1/projects/${other.id}/tasks/${task.id}/plan`, { headers })).status, 404);
    const running = store.getTask(project.id, task.id)!;
    store.transitionTask(project.id, task.id, running.revision, 'blocked', 'Review remaining work');
    assert.throws(() => store.saveTaskPlan(project.id, task.id, 1, { steps: [step('first'), steps[1]] },
      { reuseCompletedStepIds: ['first'] }), /INVALID_PLAN_STEP_REUSE/);
    store.saveTaskPlan(project.id, task.id, 1, { steps }, { reuseCompletedStepIds: ['first'] });
    assert.deepEqual(store.getTaskPlanReadiness(project.id, task.id)?.milestones, [
      { stepId: 'first', state: 'completed', evidence: planMilestoneEvidence(report, 2), reusedFromRevision: 1 }
    ]);
    assert.throws(() => store.getTaskPlanReadiness(other.id, task.id), /TASK_NOT_FOUND/);
  } finally { app.dispose(); store.close(); }
});

test('plan rejects cycles, duplicate IDs and missing dependencies', () => {
  assert.throws(() => validateTaskPlan({ steps: [step('a', ['b']), step('b', ['a'])] }), /CYCLIC_TASK_PLAN/);
  assert.throws(() => validateTaskPlan({ steps: [step('a', ['a'])] }), /CYCLIC_TASK_PLAN/);
  assert.throws(() => validateTaskPlan({ steps: [step('a'), step('a')] }), /DUPLICATE_PLAN_STEP/);
  assert.throws(() => validateTaskPlan({ steps: [step('a', ['missing'])] }), /UNKNOWN_PLAN_DEPENDENCY/);
});

test('plan validates bounded per-step model, tool and time budgets', () => {
  const withBudget = (budget: unknown) => ({ steps: [{ ...step('bounded'), budget }] });
  assert.deepEqual(validateTaskPlan(withBudget({ maxModelCalls: 2, maxToolCalls: 8, timeoutMs: 15_000 }))[0]?.budget,
    { maxModelCalls: 2, maxToolCalls: 8, timeoutMs: 15_000 });
  for (const budget of [{}, { maxModelCalls: 0 }, { maxModelCalls: 13 }, { maxToolCalls: 0 },
    { maxToolCalls: 65 }, { timeoutMs: 999 }, { timeoutMs: 300_001 }, { timeoutMs: 1000.5 },
    { timeoutMs: 1000, unexpected: true }]) {
    assert.throws(() => validateTaskPlan(withBudget(budget)), /INVALID_TASK_PLAN/);
  }
});

test('plan validates scoped specialist roles', () => {
  const explicit = validateTaskPlan({ steps: [{ ...step('research'), specialist: 'research' }] });
  assert.equal(explicit[0]?.specialist, 'research');
  assert.equal(validateTaskPlan({ steps: [step('default')] })[0]?.specialist, undefined,
    'older plans remain compatible and receive the general role at execution time');
  assert.throws(() => validateTaskPlan({ steps: [{ ...step('unknown'), specialist: 'administrator' }] }), /INVALID_TASK_PLAN/);
  const browserStep = validateTaskPlan({ steps: [{ ...step('inspect'), specialist: 'browser',
    acceptanceCheck: { kind: 'tool-succeeded', toolId: 'browser.readPage' } }] });
  assert.equal(browserStep[0]?.acceptanceCheck?.toolId, 'browser.readPage');
  const accessibilityStep = validateTaskPlan({ steps: [{ ...step('inspect-accessibility'), specialist: 'browser',
    acceptanceCheck: { kind: 'tool-succeeded', toolId: 'browser.readAccessibilityTree' } }] });
  assert.equal(accessibilityStep[0]?.acceptanceCheck?.toolId, 'browser.readAccessibilityTree');
});

test('authenticated plans persist revisions, reject stale edits and isolate other projects', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'echa-task-plan-')), 'plan.db');
  const store = new Store(path);
  const project = store.createProject('Planning');
  const other = store.createProject('Other project');
  const task = store.createTask(project.id, 'Plan a task');
  const token = fixtureRandomBytes(32).toString('hex');
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const app = createApi(store, token);
  const endpoint = (id: string) => `/v1/projects/${id}/tasks/${task.id}/plan`;
  const put = (id: string, revision: number, steps: ReturnType<typeof step>[]) => app.request(endpoint(id), {
    method: 'PUT', headers, body: JSON.stringify({ revision, steps })
  });
  try {
    assert.equal((await app.request(endpoint(project.id))).status, 401);
    assert.deepEqual(await (await app.request(endpoint(project.id), { headers })).json(), { plan: null, readiness: null });
    assert.equal((await put(other.id, 0, [step('isolated')])).status, 404);
    assert.equal((await put(project.id, 0, [step('cycle', ['cycle'])])).status, 400);
    assert.equal((await put(project.id, 0, [step('first')])).status, 200);
    assert.equal((await put(project.id, 0, [step('stale')])).status, 409);
    assert.equal((await put(project.id, 1, [step('second', ['first']), step('first')])).status, 200);
    store.transitionTask(project.id, task.id, task.revision, 'running');
    assert.equal((await put(project.id, 2, [step('active')])).status, 409);
  } finally { app.dispose(); store.close(); }
  const reopened = new Store(path);
  try {
    assert.equal(reopened.getTaskPlan(project.id, task.id)?.revision, 2);
    assert.deepEqual(reopened.getTaskPlan(project.id, task.id)?.steps.map(item => item.id), ['first', 'second']);
    assert.equal(reopened.events(project.id).filter(event => event.type === 'task.plan-saved').length, 2);
  } finally { reopened.close(); }
});

test('parallel roots and dependent steps have deterministic readiness under partial completion and cancellation', () => {
  const plan = { steps: [step('final', ['join']), step('join', ['a', 'b']), step('a'), step('b'), step('independent')] };
  assert.deepEqual(validateTaskPlan(plan).map(item => item.id), ['a', 'b', 'join', 'final', 'independent']);
  const states = new Map<string, PlanStepState>([['a', 'completed'], ['b', 'running']]);
  assert.deepEqual([...classifyPlanSteps(plan, states).values()], ['completed', 'running', 'waiting', 'waiting', 'ready']);
  for (const terminal of ['failed', 'cancelled'] as const) {
    states.set('b', terminal);
    assert.deepEqual([...classifyPlanSteps(plan, states).values()], ['completed', terminal, 'blocked', 'blocked', 'ready']);
  }
  states.set('b', 'completed');
  assert.equal(classifyPlanSteps(plan, states).get('join'), 'ready');
});

test('durable claims gate dependencies, reject duplicate and cross-project completion, and persist readiness', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'echa-plan-claims-')), 'claims.db');
  const store = new Store(path);
  const project = store.createProject('Claims');
  const other = store.createProject('Other');
  const task = store.createTask(project.id, 'Execute plan');
  try {
    const plan = store.saveTaskPlan(project.id, task.id, 0, { steps: [step('finish', ['a', 'b']), step('a'), step('b')] });
    assert.deepEqual([...store.getTaskPlanReadiness(project.id, task.id)!.readiness.values()], ['ready', 'ready', 'waiting']);
    assert.throws(() => store.claimTaskPlanStep(project.id, task.id, plan.revision, 'a'), /TASK_NOT_RUNNING/);
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const a = store.claimTaskPlanStep(project.id, task.id, plan.revision, 'a');
    const b = store.claimTaskPlanStep(project.id, task.id, plan.revision, 'b');
    assert.throws(() => store.claimTaskPlanStep(project.id, task.id, plan.revision, 'a'), /TASK_PLAN_STEP_NOT_READY/);
    assert.throws(() => store.claimTaskPlanStep(project.id, task.id, plan.revision, 'finish'), /TASK_PLAN_STEP_NOT_READY/);
    assert.throws(() => store.finishTaskPlanStep(other.id, task.id, a, 'completed'), /TASK_NOT_RUNNING/);
    assert.throws(() => store.finishTaskPlanStep(project.id, task.id, 'wrong-claim', 'completed'), /TASK_PLAN_STEP_NOT_CLAIMED/);
    store.finishTaskPlanStep(project.id, task.id, a, 'completed');
    assert.throws(() => store.finishTaskPlanStep(project.id, task.id, a, 'completed'), /TASK_PLAN_STEP_NOT_CLAIMED/);
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)!.readiness.get('finish'), 'waiting');
    store.finishTaskPlanStep(project.id, task.id, b, 'completed');
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)!.readiness.get('finish'), 'ready');
    const finish = store.claimTaskPlanStep(project.id, task.id, plan.revision, 'finish');
    store.finishTaskPlanStep(project.id, task.id, finish, 'completed');
    assert.deepEqual([...store.getTaskPlanReadiness(project.id, task.id)!.readiness.values()], ['completed', 'completed', 'completed']);
    assert.equal(store.events(project.id).filter(event => event.type === 'task.plan-step-started').length, 3);
    assert.equal(store.events(project.id).filter(event => event.type === 'task.plan-step-finished').length, 3);
  } finally { store.close(); }
  const reopened = new Store(path);
  try {
    assert.deepEqual([...reopened.getTaskPlanReadiness(project.id, task.id)!.readiness.values()], ['completed', 'completed', 'completed']);
  } finally { reopened.close(); }
});

test('failed and cancelled claims block descendants while independent work stays ready', () => {
  for (const terminal of ['failed', 'cancelled'] as const) {
    const store = new Store(join(mkdtempSync(join(tmpdir(), `echa-plan-${terminal}-`)), 'plan.db'));
    try {
      const project = store.createProject(terminal);
      const task = store.createTask(project.id, 'Blocked dependency');
      const plan = store.saveTaskPlan(project.id, task.id, 0, { steps: [step('root'), step('child', ['root']), step('independent')] });
      store.transitionTask(project.id, task.id, task.revision, 'running');
      store.finishTaskPlanStep(project.id, task.id, store.claimTaskPlanStep(project.id, task.id, plan.revision, 'root'), terminal);
      const readiness = store.getTaskPlanReadiness(project.id, task.id)!.readiness;
      assert.equal(readiness.get('root'), terminal);
      assert.equal(readiness.get('child'), 'blocked');
      assert.equal(readiness.get('independent'), 'ready');
      assert.throws(() => store.claimTaskPlanStep(project.id, task.id, plan.revision, 'child'), /TASK_PLAN_STEP_NOT_READY/);
    } finally { store.close(); }
  }
});

test('startup recovery fails interrupted claims once and blocks their task without replay', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'echa-plan-interrupted-')), 'plan.db');
  const first = new Store(path);
  const project = first.createProject('Recovery');
  const task = first.createTask(project.id, 'Interrupted step');
  const plan = first.saveTaskPlan(project.id, task.id, 0, { steps: [step('root'), step('child', ['root'])] });
  first.transitionTask(project.id, task.id, task.revision, 'running');
  first.claimTaskPlanStep(project.id, task.id, plan.revision, 'root');
  first.close();
  const reopened = new Store(path);
  try {
    assert.deepEqual(reopened.reconcileInterruptedExecution(), { uncertainEffects: 0, blockedTasks: 1 });
    assert.equal(reopened.getTask(project.id, task.id)?.state, 'blocked');
    assert.equal(reopened.getTaskPlanReadiness(project.id, task.id)?.readiness.get('root'), 'failed');
    assert.equal(reopened.getTaskPlanReadiness(project.id, task.id)?.readiness.get('child'), 'blocked');
    assert.deepEqual(reopened.reconcileInterruptedExecution(), { uncertainEffects: 0, blockedTasks: 0 });
    assert.equal(reopened.events(project.id).filter(event => event.type === 'task.plan-step-interrupted').length, 1);
  } finally { reopened.close(); }
});

test('explicit replan reuses only unchanged completed steps and their completed dependencies', () => {
  const store = new Store(join(mkdtempSync(join(tmpdir(), 'echa-replan-')), 'plan.db'));
  try {
    const project = store.createProject('Replan');
    const task = store.createTask(project.id, 'Repair failed work');
    const first = store.saveTaskPlan(project.id, task.id, 0,
      { steps: [step('root'), step('child', ['root']), step('failed', ['child'])] });
    store.transitionTask(project.id, task.id, task.revision, 'running');
    for (const id of ['root', 'child']) store.finishTaskPlanStep(project.id, task.id,
      store.claimTaskPlanStep(project.id, task.id, first.revision, id), 'completed');
    store.finishTaskPlanStep(project.id, task.id,
      store.claimTaskPlanStep(project.id, task.id, first.revision, 'failed'), 'failed');
    const running = store.getTask(project.id, task.id)!;
    store.transitionTask(project.id, task.id, running.revision, 'blocked', 'Step failed');
    const proposed = { steps: [step('root'), step('child', ['root']), step('repair', ['child'])] };
    assert.throws(() => store.saveTaskPlan(project.id, task.id, first.revision, proposed,
      { reuseCompletedStepIds: ['child'] }), /INVALID_PLAN_STEP_REUSE/);
    assert.throws(() => store.saveTaskPlan(project.id, task.id, first.revision, proposed,
      { reuseCompletedStepIds: ['failed'] }), /INVALID_PLAN_STEP_REUSE/);
    assert.throws(() => store.saveTaskPlan(project.id, task.id, first.revision, proposed,
      { reuseCompletedStepIds: ['root', 'root'] }), /INVALID_PLAN_STEP_REUSE/);
    assert.throws(() => store.saveTaskPlan(project.id, task.id, first.revision,
      { steps: [step('root'), step('child', ['root'])] },
      { reuseCompletedStepIds: ['root', 'child'] }), /INVALID_PLAN_STEP_REUSE/);
    assert.throws(() => store.saveTaskPlan(project.id, task.id, first.revision,
      { steps: [{ ...step('root'), acceptance: 'Different evidence' }, step('child', ['root'])] },
      { reuseCompletedStepIds: ['root', 'child'] }), /INVALID_PLAN_STEP_REUSE/);
    const second = store.saveTaskPlan(project.id, task.id, first.revision, proposed,
      { reuseCompletedStepIds: ['root', 'child'] });
    assert.equal(second.revision, 2);
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('repair'), 'ready');
    assert.deepEqual([...store.getTaskPlanReadiness(project.id, task.id)!.readiness.values()],
      ['completed', 'completed', 'ready']);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS count FROM task_plan_step_runs WHERE task_id=? AND plan_revision=1')
      .get(task.id)?.count, 3);
    assert.equal(store.events(project.id).findLast(event => event.type === 'task.plan-saved')?.payload.reusedStepIds?.length, 2);
  } finally { store.close(); }
});

test('replan reuses a completed step when budget values match regardless of object key order', () => {
  const store = new Store(join(mkdtempSync(join(tmpdir(), 'echa-replan-budget-')), 'plan.db'));
  try {
    const project = store.createProject('Replan budget');
    const task = store.createTask(project.id, 'Continue within the same budget');
    const budget = { maxModelCalls: 3, maxToolCalls: 8, timeoutMs: 30_000 };
    const first = store.saveTaskPlan(project.id, task.id, 0, {
      steps: [{ ...step('root'), budget }, step('next', ['root'])]
    });
    store.transitionTask(project.id, task.id, task.revision, 'running');
    store.finishTaskPlanStep(project.id, task.id,
      store.claimTaskPlanStep(project.id, task.id, first.revision, 'root'), 'completed');
    const running = store.getTask(project.id, task.id)!;
    store.transitionTask(project.id, task.id, running.revision, 'blocked', 'Continue after review');

    assert.throws(() => store.saveTaskPlan(project.id, task.id, first.revision, {
      steps: [{ ...step('root'), budget: { ...budget, maxModelCalls: 4 } }, step('next', ['root'])]
    }, { reuseCompletedStepIds: ['root'] }), /INVALID_PLAN_STEP_REUSE/);

    const second = store.saveTaskPlan(project.id, task.id, first.revision, {
      steps: [{ ...step('root'), budget: { timeoutMs: budget.timeoutMs, maxToolCalls: budget.maxToolCalls, maxModelCalls: budget.maxModelCalls } }, step('next', ['root'])]
    }, { reuseCompletedStepIds: ['root'] });
    assert.equal(second.revision, 2);
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('root'), 'completed');
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('next'), 'ready');
  } finally { store.close(); }
});

test('replan cannot reuse a completed step after its specialist role changes', () => {
  const store = new Store(join(mkdtempSync(join(tmpdir(), 'echa-replan-specialist-')), 'plan.db'));
  try {
    const project = store.createProject('Replan specialist');
    const task = store.createTask(project.id, 'Continue with the same role');
    const first = store.saveTaskPlan(project.id, task.id, 0, {
      steps: [{ ...step('root'), specialist: 'research' }, step('repair', ['root'])]
    });
    store.transitionTask(project.id, task.id, task.revision, 'running');
    store.finishTaskPlanStep(project.id, task.id,
      store.claimTaskPlanStep(project.id, task.id, first.revision, 'root'), 'completed');
    const running = store.getTask(project.id, task.id)!;
    store.transitionTask(project.id, task.id, running.revision, 'blocked', 'Continue after review');

    assert.throws(() => store.saveTaskPlan(project.id, task.id, first.revision, {
      steps: [{ ...step('root'), specialist: 'review' }, step('repair', ['root'])]
    }, { reuseCompletedStepIds: ['root'] }), /INVALID_PLAN_STEP_REUSE/);
  } finally { store.close(); }
});

test('replan resets progress by default and requires review of uncertain effects', () => {
  const store = new Store(join(mkdtempSync(join(tmpdir(), 'echa-replan-review-')), 'plan.db'));
  try {
    const project = store.createProject('Replan review');
    const task = store.createTask(project.id, 'Recover effect');
    const first = store.saveTaskPlan(project.id, task.id, 0, { steps: [step('root'), step('next', ['root'])] });
    store.transitionTask(project.id, task.id, task.revision, 'running');
    store.finishTaskPlanStep(project.id, task.id,
      store.claimTaskPlanStep(project.id, task.id, first.revision, 'root'), 'completed');
    const effect = store.claimToolEffect(project.id, task.id, 'workspace.read', 'input-hash', 'effect-1');
    assert.ok(store.claimToolEffectOutboxDispatch(effect.id, 'interrupted-worker'));
    const running = store.getTask(project.id, task.id)!;
    store.transitionTask(project.id, task.id, running.revision, 'blocked', 'Tool response lost');
    assert.throws(() => store.saveTaskPlan(project.id, task.id, first.revision,
      { steps: [step('root'), step('next', ['root'])] }), /TASK_PLAN_EFFECT_REVIEW_REQUIRED/);
    assert.equal(store.reconcilePendingEffects(), 1);
    assert.throws(() => store.saveTaskPlan(project.id, task.id, first.revision,
      { steps: [step('root'), step('next', ['root'])] }), /TASK_PLAN_EFFECT_REVIEW_REQUIRED/);
    store.reviewUncertainTaskEffect(project.id, task.id, effect.id, 'inconclusive');
    assert.throws(() => store.saveTaskPlan(project.id, task.id, first.revision,
      { steps: [step('root'), step('next', ['root'])] }), /TASK_PLAN_EFFECT_REVIEW_REQUIRED/);
    store.reviewUncertainTaskEffect(project.id, task.id, effect.id, 'observed');
    const second = store.saveTaskPlan(project.id, task.id, first.revision,
      { steps: [step('root'), step('next', ['root'])] });
    assert.equal(second.revision, 2);
    assert.deepEqual([...store.getTaskPlanReadiness(project.id, task.id)!.readiness.values()], ['ready', 'waiting']);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS count FROM task_plan_step_runs WHERE task_id=? AND plan_revision=1')
      .get(task.id)?.count, 1);
  } finally { store.close(); }
});

test('parallel read-only designation is validated and prevents reuse after a policy change', () => {
  const store = new Store(':memory:');
  try {
    assert.throws(() => validateTaskPlan({ steps: [{ ...step('a'), parallelReadOnly: 'yes' }] }), /INVALID_TASK_PLAN/);
    const project = store.createProject('Parallel policy');
    const task = store.createTask(project.id, 'Read sources');
    const plan = store.saveTaskPlan(project.id, task.id, 0, { steps: [
      { ...step('a'), parallelReadOnly: true }, step('b', ['a'])
    ] });
    store.transitionTask(project.id, task.id, task.revision, 'running');
    store.finishTaskPlanStep(project.id, task.id, store.claimTaskPlanStep(project.id, task.id, plan.revision, 'a'), 'completed');
    const running = store.getTask(project.id, task.id)!;
    store.transitionTask(project.id, task.id, running.revision, 'blocked', 'Review');
    assert.throws(() => store.saveTaskPlan(project.id, task.id, plan.revision, { steps: [step('a'), step('b', ['a'])] },
      { reuseCompletedStepIds: ['a'] }), /INVALID_PLAN_STEP_REUSE/);
    const next = store.saveTaskPlan(project.id, task.id, plan.revision, { steps: [
      { ...step('a'), parallelReadOnly: true }, step('b', ['a'])
    ] }, { reuseCompletedStepIds: ['a'] });
    assert.equal(next.revision, 2);
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('a'), 'completed');
  } finally { store.close(); }
});
