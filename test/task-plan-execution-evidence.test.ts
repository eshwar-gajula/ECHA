import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Store } from '../src/storage.js';
import type { WorkspaceReadClaim } from '../src/task-contracts.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

const step = (id: string, dependsOn: string[] = []) => ({ id, objective: id, acceptance: 'Verify result', dependsOn });
const claim: WorkspaceReadClaim = { kind: 'workspace.readText', path: 'src/example.ts', sha256: 'a'.repeat(64) };
const evidence = { text: 'Verified the source file.', claims: [claim] };

test('completed plan evidence survives restart and explicit revision reuse without inventing legacy evidence', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-plan-execution-evidence-'));
  const path = join(dir, 'plan.db');
  let store = new Store(path);
  try {
    const project = store.createProject('Evidence');
    const other = store.createProject('Other');
    const task = store.createTask(project.id, 'Inspect');
    const steps = [step('inspect'), step('legacy', ['inspect']), step('repair', ['legacy'])];
    store.saveTaskPlan(project.id, task.id, 0, { steps });
    store.transitionTask(project.id, task.id, task.revision, 'running');
    store.setTaskWorkspaceIdentity(project.id, task.id, await captureWorkspaceDirectoryIdentity(dir));
    store.finishTaskPlanStep(project.id, task.id, store.claimTaskPlanStep(project.id, task.id, 1, 'inspect'), 'completed', undefined, evidence);
    store.finishTaskPlanStep(project.id, task.id, store.claimTaskPlanStep(project.id, task.id, 1, 'legacy'), 'completed');
    store.finishTaskPlanStep(project.id, task.id, store.claimTaskPlanStep(project.id, task.id, 1, 'repair'), 'failed');
    const running = store.getTask(project.id, task.id)!;
    store.transitionTask(project.id, task.id, running.revision, 'blocked', 'Review');
    store.close();
    store = new Store(path);
    const expected = [{ stepId: 'inspect', ...evidence }];
    assert.deepEqual(store.getCompletedTaskPlanEvidence(project.id, task.id, 1), expected);
    assert.throws(() => store.getCompletedTaskPlanEvidence(other.id, task.id, 1));
    store.saveTaskPlan(project.id, task.id, 1, { steps }, { reuseCompletedStepIds: ['inspect', 'legacy'] });
    store.close();
    store = new Store(path);
    assert.throws(() => store.getCompletedTaskPlanEvidence(project.id, task.id, 1), /TASK_PLAN_REVISION_CONFLICT/);
    assert.deepEqual(store.getCompletedTaskPlanEvidence(project.id, task.id, 2), expected);
    const returned = store.getCompletedTaskPlanEvidence(project.id, task.id, 2);
    returned[0]!.claims[0]!.path = 'changed';
    assert.deepEqual(store.getCompletedTaskPlanEvidence(project.id, task.id, 2), expected);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('invalid evidence cannot complete a claimed step or be attached to a failed step', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-plan-evidence-validation-'));
  const store = new Store(join(dir, 'plan.db'));
  try {
    const project = store.createProject('Validation');
    const task = store.createTask(project.id, 'Inspect');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [step('inspect')] });
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const id = store.claimTaskPlanStep(project.id, task.id, 1, 'inspect');
    assert.throws(() => store.finishTaskPlanStep(project.id, task.id, id, 'completed', undefined, evidence), /INVALID_PLAN_EXECUTION_EVIDENCE/);
    store.setTaskWorkspaceIdentity(project.id, task.id, await captureWorkspaceDirectoryIdentity(dir));
    for (const invalid of [
      { text: '', claims: [] }, { text: 'x'.repeat(4001), claims: [] },
      { text: 'Checked', claims: [{ ...claim, sha256: 'bad' }] },
      { text: 'Checked', claims: [{ ...claim, path: '\u0000' }] },
      { text: 'Checked', claims: Array.from({ length: 21 }, () => claim) },
      { text: 'Checked', claims: [{ ...claim, kind: 'unexpected' }] }
    ]) {
      assert.throws(() => store.finishTaskPlanStep(project.id, task.id, id, 'completed', undefined, invalid as typeof evidence), /INVALID_PLAN_EXECUTION_EVIDENCE/);
    }
    assert.throws(() => store.finishTaskPlanStep(project.id, task.id, id, 'failed', undefined, evidence), /INVALID_PLAN_EXECUTION_EVIDENCE/);
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('inspect'), 'running');
    assert.deepEqual(store.getCompletedTaskPlanEvidence(project.id, task.id, 1), []);
    store.finishTaskPlanStep(project.id, task.id, id, 'completed', undefined, evidence);
    assert.deepEqual(store.getCompletedTaskPlanEvidence(project.id, task.id, 1), [{ stepId: 'inspect', ...evidence }]);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('workspace binding changes invalidate stored evidence and legacy-free text evidence needs no binding', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-plan-evidence-binding-'));
  const store = new Store(join(dir, 'plan.db'));
  try {
    const project = store.createProject('Binding');
    const task = store.createTask(project.id, 'Inspect');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [step('text'), step('inspect', ['text'])] });
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const textEvidence = { text: 'No file claims.', claims: [] };
    store.finishTaskPlanStep(project.id, task.id, store.claimTaskPlanStep(project.id, task.id, 1, 'text'), 'completed', undefined, textEvidence);
    store.setTaskWorkspaceIdentity(project.id, task.id, await captureWorkspaceDirectoryIdentity(dir));
    store.finishTaskPlanStep(project.id, task.id, store.claimTaskPlanStep(project.id, task.id, 1, 'inspect'), 'completed', undefined, evidence);
    store.db.prepare('UPDATE task_workspace_bindings SET inode_id=? WHERE task_id=?').run('987654321', task.id);
    assert.throws(() => store.getCompletedTaskPlanEvidence(project.id, task.id, 1), /TASK_PLAN_WORKSPACE_IDENTITY_CHANGED/);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('corrupt persisted evidence fails closed on recovery', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Corrupt evidence');
    const task = store.createTask(project.id, 'Inspect');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [step('inspect')] });
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const id = store.claimTaskPlanStep(project.id, task.id, 1, 'inspect');
    store.finishTaskPlanStep(project.id, task.id, id, 'completed', undefined, { text: 'Checked', claims: [] });
    const update = store.db.prepare('UPDATE task_plan_step_runs SET execution_evidence_json=? WHERE claim_id=?');
    for (const invalid of ['not-json', '{}', JSON.stringify({ text: 'Checked', claims: [claim], workspaceFingerprint: null }),
      JSON.stringify({ text: 'Checked', claims: [], workspaceFingerprint: null, extra: true })]) {
      update.run(invalid, id);
      assert.throws(() => store.getCompletedTaskPlanEvidence(project.id, task.id, 1), /INVALID_PLAN_EXECUTION_EVIDENCE/);
    }
  } finally { store.close(); }
});
