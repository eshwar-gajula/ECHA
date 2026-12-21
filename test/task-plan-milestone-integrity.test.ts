import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Store } from '../src/storage.js';

test('milestone migration rejects a partial column pair', () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-milestone-integrity-'));
  const path = join(dir, 'store.db');
  const store = new Store(path);
  try {
    store.db.exec('ALTER TABLE task_plan_step_runs DROP COLUMN reused_from_revision; PRAGMA user_version=68');
  } finally { store.close(); }
  try {
    assert.throws(() => new Store(path), /PLAN_MILESTONE_MIGRATION_INCOMPLETE/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('milestone reads reject malformed or unreported persisted evidence', () => {
  const store = new Store(':memory:');
  const project = store.createProject('Evidence');
  const task = store.createTask(project.id, 'Check evidence');
  try {
    store.saveTaskPlan(project.id, task.id, 0, { steps: [
      { id: 'check', objective: 'Check', acceptance: 'Review', dependsOn: [], milestone: true }
    ] });
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const claim = store.claimTaskPlanStep(project.id, task.id, 1, 'check');
    const update = store.db.prepare('UPDATE task_plan_step_runs SET milestone_evidence_json=? WHERE claim_id=?');
    update.run('{"reportSha256":"' + 'a'.repeat(64) + '","checkedFileClaims":1}', claim);
    assert.throws(() => store.getTaskPlanReadiness(project.id, task.id), /INVALID_PLAN_MILESTONE_EVIDENCE/);
    store.finishTaskPlanStep(project.id, task.id, claim, 'completed', { text: 'Checked', checkedFileClaims: 1 });
    for (const invalid of ['not-json', '{}', '{"reportSha256":"bad","checkedFileClaims":0}',
      JSON.stringify({ reportSha256: 'a'.repeat(64), checkedFileClaims: 21 }),
      JSON.stringify({ reportSha256: 'a'.repeat(64), checkedFileClaims: 0, extra: true })]) {
      update.run(invalid, claim);
      assert.throws(() => store.getTaskPlanReadiness(project.id, task.id), /INVALID_PLAN_MILESTONE_EVIDENCE/);
    }
  } finally { store.close(); }
});
