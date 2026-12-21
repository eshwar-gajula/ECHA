import { randomUUID } from 'node:crypto';
import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';
import type { Harness } from '../src/harness.js';
import { AGENT_ASSIGNMENT_ROLE_VALUES, MAX_AGENT_ASSIGNMENTS_PER_TASK } from '../src/agent-assignments.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

const token = randomUUID();
const input = (overrides: Record<string, unknown> = {}) => ({
  specialist: 'research', objective: 'Find the current official constraints', acceptance: 'Return source names and verified excerpts', ...overrides
});

test('schema 28 migrates assignments without losing task plans', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'echa-assignment-migration-')), 'echa.db');
  const first = new Store(path);
  const project = first.createProject('Migration');
  const task = first.createTask(project.id, 'Preserve this task');
  first.saveTaskPlan(project.id, task.id, 0, { steps: [{ id: 'read', objective: 'Read', acceptance: 'Evidence', dependsOn: [] }] });
  try {
    assert.equal((first.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
    first.db.exec('DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX agent_assignments_parent_created; DROP INDEX agent_assignments_child; DROP TABLE agent_assignments; DROP INDEX IF EXISTS agent_supervisor_syntheses_one_active; DROP INDEX IF EXISTS agent_supervisor_syntheses_source; DROP TABLE IF EXISTS agent_supervisor_syntheses; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_one_approved; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_source; DROP TABLE IF EXISTS agent_supervisor_parent_recoveries; DROP INDEX IF EXISTS agent_assignment_conflict_reviews_current; DROP TABLE IF EXISTS agent_assignment_conflict_reviews; DROP TABLE IF EXISTS agent_supervisor_child_retries; DROP TABLE IF EXISTS agent_supervisor_run_child_snapshots; DROP TABLE IF EXISTS agent_assignment_attempt_counters; ALTER TABLE agent_supervisor_run_children DROP COLUMN plan_revision; DROP INDEX IF EXISTS agent_supervisor_syntheses_one_active; DROP INDEX IF EXISTS agent_supervisor_syntheses_source; DROP TABLE IF EXISTS agent_supervisor_syntheses; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_one_approved; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_source; DROP TABLE IF EXISTS agent_supervisor_parent_recoveries; DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=27;');
  } finally { first.close(); }
  const migrated = new Store(path);
  try {
    assert.equal((migrated.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
    assert.equal(migrated.getTask(project.id, task.id)?.objective, 'Preserve this task');
    assert.equal(migrated.getTaskPlan(project.id, task.id)?.steps[0]?.id, 'read');
    const indexes = migrated.db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='agent_assignments'").all().map(row => row.name);
    for (const name of ['agent_assignments_identity_child', 'agent_assignments_parent_created', 'agent_assignments_child', 'agent_assignments_activity_order']) assert.ok(indexes.includes(name), name);
  } finally { migrated.close(); }
});

test('schema 37 expands specialist roles while preserving assignment records and related foreign keys', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'echa-specialist-role-migration-')), 'echa.db');
  const first = new Store(path);
  let projectId = '';
  let parentTaskId = '';
  let assignmentId = '';
  let reportId = '';
  try {
    const project = first.createProject('Role migration');
    const parent = first.createTask(project.id, 'Keep an existing specialist report');
    const assignment = first.createAgentAssignment(project.id, parent.id, input(), 'role-migration-existing');
    projectId = project.id;
    parentTaskId = parent.id;
    assignmentId = assignment.id;
    const child = first.transitionTask(project.id, assignment.childTaskId, assignment.childTask.revision, 'running');
    const report = first.recordAgentAssignmentResult(project.id, child.id, 'role-migration-report', {
      evidence: 'The prior specialist report must survive role catalog changes.', claims: []
    });
    assert.ok(report);
    reportId = report.id;

    first.db.exec(`DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique;
      PRAGMA foreign_keys=OFF;
      CREATE TABLE agent_assignments_v37 (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        parent_task_id TEXT NOT NULL,
        child_task_id TEXT NOT NULL,
        specialist TEXT NOT NULL CHECK(specialist IN ('research','coding','document','security','automation','testing','review')),
        objective TEXT NOT NULL CHECK(length(objective) BETWEEN 1 AND 1000),
        acceptance TEXT NOT NULL CHECK(length(acceptance) BETWEEN 1 AND 1000),
        budget_json TEXT NOT NULL CHECK(json_valid(budget_json) AND json_type(budget_json)='object'),
        idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 128),
        created_at TEXT NOT NULL,
        UNIQUE(project_id,parent_task_id,idempotency_key),
        UNIQUE(project_id,child_task_id),
        FOREIGN KEY(parent_task_id,project_id) REFERENCES tasks(id,project_id) ON DELETE CASCADE,
        FOREIGN KEY(child_task_id,project_id) REFERENCES tasks(id,project_id) ON DELETE CASCADE
      );
      INSERT INTO agent_assignments_v37 SELECT * FROM agent_assignments;
      DROP TABLE agent_assignments;
      ALTER TABLE agent_assignments_v37 RENAME TO agent_assignments;
      CREATE UNIQUE INDEX agent_assignments_identity_child ON agent_assignments(id,project_id,child_task_id);
      CREATE INDEX agent_assignments_parent_created ON agent_assignments(project_id,parent_task_id,created_at,id);
      CREATE INDEX agent_assignments_child ON agent_assignments(project_id,child_task_id);
      DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=37;
      PRAGMA foreign_keys=ON;
    `);
    assert.equal(first.db.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally { first.close(); }

  const migrated = new Store(path);
  try {
    assert.equal(Number((migrated.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), DATABASE_SCHEMA_VERSION);
    const existing = migrated.getAgentAssignment(projectId, parentTaskId, assignmentId);
    assert.equal(existing?.results[0]?.id, reportId);
    assert.equal(existing?.results[0]?.evidence, 'The prior specialist report must survive role catalog changes.');
    assert.equal(migrated.db.prepare('SELECT COUNT(*) AS count FROM agent_assignments').get()?.count, 1);
    assert.equal(migrated.db.prepare('SELECT COUNT(*) AS count FROM agent_assignment_results WHERE id=?').get(reportId)?.count, 1);

    for (const [index, specialist] of AGENT_ASSIGNMENT_ROLE_VALUES.entries()) {
      const roleParent = migrated.createTask(projectId, `Validate specialist role ${specialist}`);
      const assignment = migrated.createAgentAssignment(projectId, roleParent.id,
        input({ specialist, objective: `Validate ${specialist} role persistence` }), `role-migration-${index}-${specialist}`);
      assert.equal(assignment.specialist, specialist);
    }
    assert.equal(migrated.db.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally { migrated.close(); rmSync(join(path, '..'), { recursive: true, force: true }); }
});

test('schema 31 adds structured workspace claims while preserving legacy evidence', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-assignment-schema31-'));
  const root = join(directory, 'workspace');
  mkdirSync(root);
  const path = join(directory, 'echa.db');
  const first = new Store(path);
  try {
    const project = first.createProject('Schema 31 migration');
    const parent = first.createTask(project.id, 'Preserve proof');
    const assignment = first.createAgentAssignment(project.id, parent.id, input(), 'schema31-assignment');
    const running = first.transitionTask(project.id, assignment.childTaskId, assignment.childTask.revision, 'running');
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity);
    first.setTaskWorkspaceIdentity(project.id, running.id, identity);
    first.setTaskWorkspaceCompletionEvidence(project.id, running.id, 'Model-reported evidence awaiting review.', [
      { kind: 'workspace.readText', path: 'docs/release notes.md', sha256: 'a'.repeat(64) }
    ]);
    first.db.exec('DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; ALTER TABLE task_workspace_bindings DROP COLUMN completion_claims_json; DROP INDEX IF EXISTS agent_supervisor_syntheses_one_active; DROP INDEX IF EXISTS agent_supervisor_syntheses_source; DROP TABLE IF EXISTS agent_supervisor_syntheses; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_one_approved; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_source; DROP TABLE IF EXISTS agent_supervisor_parent_recoveries; DROP INDEX IF EXISTS agent_assignment_conflict_reviews_current; DROP TABLE IF EXISTS agent_assignment_conflict_reviews; DROP TABLE IF EXISTS agent_supervisor_child_retries; DROP TABLE IF EXISTS agent_supervisor_run_child_snapshots; DROP TABLE IF EXISTS agent_assignment_attempt_counters; ALTER TABLE agent_supervisor_run_children DROP COLUMN plan_revision; DROP INDEX IF EXISTS agent_supervisor_syntheses_one_active; DROP INDEX IF EXISTS agent_supervisor_syntheses_source; DROP TABLE IF EXISTS agent_supervisor_syntheses; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_one_approved; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_source; DROP TABLE IF EXISTS agent_supervisor_parent_recoveries; DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=31;');
  } finally { first.close(); }

  const migrated = new Store(path);
  try {
    const version = Number((migrated.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
    assert.equal(version, DATABASE_SCHEMA_VERSION);
    const assignment = migrated.listAgentAssignments(
      (migrated.db.prepare('SELECT id FROM projects WHERE name=?').get('Schema 31 migration') as { id: string }).id,
      (migrated.db.prepare('SELECT id FROM tasks WHERE objective=?').get('Preserve proof') as { id: string }).id
    )[0]!;
    assert.deepEqual(assignment.workspaceClaims, [], 'legacy bindings start without trusted structured claims');
    assert.equal(migrated.getTaskWorkspaceCompletionEvidence(assignment.projectId, assignment.childTaskId),
      'Model-reported evidence awaiting review.');
    assert.throws(() => migrated.db.prepare(`UPDATE task_workspace_bindings SET completion_claims_json='{}' WHERE task_id=?`)
      .run(assignment.childTaskId), /CHECK constraint failed/);
  } finally { migrated.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('schema 33 migrates a durable conflict disposition journal through schema 38', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'echa-conflict-review-migration-')), 'echa.db');
  const first = new Store(path);
  try {
    first.db.exec('DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX IF EXISTS agent_supervisor_syntheses_one_active; DROP INDEX IF EXISTS agent_supervisor_syntheses_source; DROP TABLE IF EXISTS agent_supervisor_syntheses; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_one_approved; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_source; DROP TABLE IF EXISTS agent_supervisor_parent_recoveries; DROP INDEX agent_assignment_conflict_reviews_current; DROP TABLE agent_assignment_conflict_reviews; DROP INDEX IF EXISTS agent_assignment_conflict_reviews_current; DROP TABLE IF EXISTS agent_assignment_conflict_reviews; DROP TABLE IF EXISTS agent_supervisor_child_retries; DROP TABLE IF EXISTS agent_supervisor_run_child_snapshots; DROP TABLE IF EXISTS agent_assignment_attempt_counters; ALTER TABLE agent_supervisor_run_children DROP COLUMN plan_revision; DROP INDEX IF EXISTS agent_supervisor_syntheses_one_active; DROP INDEX IF EXISTS agent_supervisor_syntheses_source; DROP TABLE IF EXISTS agent_supervisor_syntheses; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_one_approved; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_source; DROP TABLE IF EXISTS agent_supervisor_parent_recoveries; DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=33;');
  } finally { first.close(); }
  const migrated = new Store(path);
  try {
    assert.equal((migrated.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
    assert.equal(migrated.db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type='table' AND name='agent_assignment_conflict_reviews'").get()?.count, 1);
    assert.equal(migrated.db.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally { migrated.close(); rmSync(join(path, '..'), { recursive: true, force: true }); }
});

test('assignments merge bounded budgets and recover idempotently after a parent becomes terminal', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Durable assignments');
    const other = store.createProject('Isolated project');
    const parent = store.createTask(project.id, 'Coordinate task');
    const assignment = store.createAgentAssignment(project.id, parent.id, input({ budget: { maxModelCalls: 1 } }), 'assign-1');
    assert.deepEqual(assignment.budget, { maxModelCalls: 1, maxToolCalls: 16, timeoutMs: 60_000 });
    assert.deepEqual(store.getTaskPlan(project.id, assignment.childTaskId)?.steps[0]?.budget, assignment.budget);
    assert.equal(store.canCreateAgentAssignment(project.id, parent.id), true);
    assert.throws(() => store.createAgentAssignment(other.id, parent.id, input(), 'wrong-project'), /TASK_NOT_FOUND/);
    assert.throws(() => store.createAgentAssignment(project.id, assignment.childTaskId, input(), 'nested'), /AGENT_ASSIGNMENT_DEPTH_LIMIT/);
    assert.throws(() => store.createAgentAssignment(project.id, parent.id, input({ objective: 'Changed' }), 'assign-1'), /IDEMPOTENCY_CONFLICT/);

    const running = store.transitionTask(project.id, parent.id, parent.revision, 'running');
    const verifying = store.transitionTask(project.id, parent.id, running.revision, 'verifying');
    store.completeTaskAfterVerification(project.id, parent.id, verifying.revision, 'verified:unit-test', 'specialist-review');
    const recovered = store.createAgentAssignment(project.id, parent.id, input({ budget: { maxModelCalls: 1 } }), 'assign-1');
    assert.equal(recovered.id, assignment.id);
    assert.throws(() => store.createAgentAssignment(project.id, parent.id, input(), 'new-after-complete'), /AGENT_ASSIGNMENT_PARENT_TERMINAL/);
  } finally { store.close(); }
});

test('assignment limit is enforced and reflected in create eligibility', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Assignment cap');
    const parent = store.createTask(project.id, 'Split bounded work');
    for (let index = 0; index < MAX_AGENT_ASSIGNMENTS_PER_TASK; index += 1) {
      store.createAgentAssignment(project.id, parent.id, input({ objective: `Independent unit ${index}` }), `unit-${index}`);
    }
    assert.equal(store.listAgentAssignments(project.id, parent.id).length, 8);
    assert.equal(store.canCreateAgentAssignment(project.id, parent.id), false);
    assert.throws(() => store.createAgentAssignment(project.id, parent.id, input(), 'unit-9'), /AGENT_ASSIGNMENT_LIMIT/);
  } finally { store.close(); }
});

test('specialist claims are idempotent, exact-key conflicts stay explicitly unverified', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Claim conflicts');
    const parent = store.createTask(project.id, 'Compare independent reports');
    const left = store.createAgentAssignment(project.id, parent.id, input(), 'claim-left');
    const right = store.createAgentAssignment(project.id, parent.id, input({ specialist: 'review' }), 'claim-right');
    const report = (assignment: typeof left, reportKey: string, value: string) => {
      const task = store.getTask(project.id, assignment.childTaskId)!;
      const running = task.state === 'running' ? task : store.transitionTask(project.id, task.id, task.revision, 'running');
      return store.recordAgentAssignmentResult(project.id, running.id, reportKey, {
        evidence: `The reported release value is ${value}.`,
        claims: [{ key: 'release.version', value, support: `Specialist-reported support for ${value}.` }]
      })!;
    };
    const leftResult = report(left, 'claim-left-report', '3.2.1');
    assert.equal(leftResult.claimState, 'reported');
    assert.equal(report(left, 'claim-left-report', '3.2.1').id, leftResult.id, 'same key replays the stored result');
    assert.throws(() => report(left, 'claim-left-report', '9.9.9'), /AGENT_RESULT_IDEMPOTENCY_CONFLICT/);
    report(right, 'claim-right-report', '3.3.0');
    const conflicts = store.listAgentAssignmentConflicts(project.id, parent.id);
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0]?.key, 'release.version');
    assert.match(conflicts[0]?.fingerprint ?? '', /^[a-f0-9]{64}$/);
    assert.deepEqual(conflicts[0]?.observations.map(item => item.value).sort(), ['3.2.1', '3.3.0']);
    assert.deepEqual(conflicts[0]?.observations.map(item => item.claimState), ['reported', 'reported']);
    assert.deepEqual(new Set(conflicts[0]?.observations.map(item => item.resultId)), new Set([leftResult.id,
      store.getAgentAssignment(project.id, parent.id, right.id)?.results[0]?.id]));
    assert.deepEqual(store.getAgentAssignment(project.id, parent.id, left.id)?.results[0]?.claims[0], {
      key: 'release.version', value: '3.2.1', support: 'Specialist-reported support for 3.2.1.'
    });
  } finally { store.close(); }
});

test('human conflict disposition is append-only, idempotent and bound to the current report snapshot', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Conflict disposition');
    const parent = store.createTask(project.id, 'Compare reports');
    const left = store.createAgentAssignment(project.id, parent.id, input(), 'disposition-left');
    const right = store.createAgentAssignment(project.id, parent.id, input({ specialist: 'review' }), 'disposition-right');
    const report = (assignment: typeof left, reportKey: string, value: string) => {
      const task = store.getTask(project.id, assignment.childTaskId)!;
      const running = task.state === 'running' ? task : store.transitionTask(project.id, task.id, task.revision, 'running');
      return store.recordAgentAssignmentResult(project.id, running.id, reportKey, {
        evidence: `The unverified report says ${value}.`,
        claims: [{ key: 'release.version', value, support: `Reported support for ${value}.` }]
      })!;
    };
    const leftResult = report(left, 'disposition-report-left', '3.2.1');
    report(right, 'disposition-report-right', '3.3.0');
    const initial = store.listAgentAssignmentConflicts(project.id, parent.id)[0]!;
    const payload = { fingerprint: initial.fingerprint, decision: 'select' as const, selectedResultId: leftResult.id,
      note: 'Select this report for the working draft pending independent source verification.' };
    const selected = store.reviewAgentAssignmentConflict(project.id, parent.id, initial.key, 'review-left', payload);
    assert.equal(selected.status, 'human-selected');
    assert.equal(selected.disposition?.decision, 'select');
    assert.equal(selected.disposition?.selectedResultId, leftResult.id);
    assert.equal(selected.observations.find(item => item.resultId === leftResult.id)?.claimState, 'reported',
      'a human selection must not reclassify the specialist claim as verified');
    assert.equal(store.reviewAgentAssignmentConflict(project.id, parent.id, initial.key, 'review-left', payload).status,
      'human-selected', 'an exact review retry returns the persisted disposition');
    assert.throws(() => store.reviewAgentAssignmentConflict(project.id, parent.id, initial.key, 'review-left', {
      ...payload, note: 'Conflicting text using the same idempotency key.'
    }), /AGENT_CONFLICT_REVIEW_IDEMPOTENCY_CONFLICT/);
    assert.throws(() => store.reviewAgentAssignmentConflict(project.id, parent.id, initial.key, 'review-invalid-result', {
      ...payload, selectedResultId: 'unrelated-result-id'
    }), /AGENT_CONFLICT_SELECTION_INVALID/);

    report(right, 'disposition-report-right-revised', '3.4.0');
    const current = store.listAgentAssignmentConflicts(project.id, parent.id)[0]!;
    assert.notEqual(current.fingerprint, initial.fingerprint);
    assert.equal(current.status, 'unresolved', 'a newer child report invalidates the old snapshot selection');
    assert.equal(current.disposition, null);
    assert.throws(() => store.reviewAgentAssignmentConflict(project.id, parent.id, initial.key, 'review-stale', payload),
      /AGENT_CONFLICT_CHANGED/);

    const kept = store.reviewAgentAssignmentConflict(project.id, parent.id, current.key, 'review-keep-unresolved', {
      fingerprint: current.fingerprint, decision: 'keep-unresolved', note: 'The available sources do not justify choosing either report.'
    });
    assert.equal(kept.status, 'unresolved');
    assert.equal(kept.disposition?.decision, 'keep-unresolved');
    assert.equal(kept.disposition?.selectedResultId, null);
  } finally { store.close(); }
});

test('conflict disposition API requires authentication, validates scope and publishes the current reviewed snapshot', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const project = store.createProject('Conflict API');
    const otherProject = store.createProject('Conflict API isolated');
    const parent = store.createTask(project.id, 'Review conflicting reports');
    const left = store.createAgentAssignment(project.id, parent.id, input(), 'api-conflict-left');
    const right = store.createAgentAssignment(project.id, parent.id, input({ specialist: 'review' }), 'api-conflict-right');
    const report = (assignment: typeof left, key: string, value: string) => {
      const task = store.getTask(project.id, assignment.childTaskId)!;
      const running = task.state === 'running' ? task : store.transitionTask(project.id, task.id, task.revision, 'running');
      return store.recordAgentAssignmentResult(project.id, running.id, key, {
        evidence: `Report: ${value}.`, claims: [{ key: 'release.version', value, support: `Unverified support for ${value}.` }]
      })!;
    };
    const leftResult = report(left, 'api-conflict-left-result', '4.0.0');
    report(right, 'api-conflict-right-result', '4.1.0');
    const path = `/v1/projects/${project.id}/tasks/${parent.id}/assignments/conflicts/release.version/disposition`;
    const conflict = store.listAgentAssignmentConflicts(project.id, parent.id)[0]!;
    const body = { fingerprint: conflict.fingerprint, decision: 'select', selectedResultId: leftResult.id,
      note: 'Prefer this report in the draft while waiting for external verification.' };
    const request = (url: string, key: string, payload: unknown) => app.request(url, {
      method: 'POST', headers: { ...headers, 'Idempotency-Key': key }, body: JSON.stringify(payload)
    });
    assert.equal((await app.request(path, { method: 'POST', body: JSON.stringify(body) })).status, 401);
    assert.equal((await request(`/v1/projects/${otherProject.id}/tasks/${parent.id}/assignments/conflicts/release.version/disposition`, 'other-project', body)).status, 404);
    assert.equal((await request(path, 'invalid-review', { ...body, note: 'short' })).status, 400);
    assert.equal((await request(path, 'invalid-selection', { ...body, selectedResultId: 'not-a-current-report' })).status, 400);
    const selectedResponse = await request(path, 'review-key', body);
    assert.equal(selectedResponse.status, 200);
    const selected = await selectedResponse.json() as { conflict: ReturnType<typeof store.listAgentAssignmentConflicts>[number] };
    assert.equal(selected.conflict.status, 'human-selected');
    assert.equal(selected.conflict.disposition?.selectedResultId, leftResult.id);
    assert.equal(selected.conflict.observations.find(item => item.resultId === leftResult.id)?.claimState, 'reported');
    assert.equal((await request(path, 'review-key', body)).status, 200, 'exact retries are idempotent');
    assert.equal((await request(path, 'review-key', { ...body,
      note: 'Different review rationale conflicts with the same request key.' })).status, 409);

    report(right, 'api-conflict-right-new-result', '4.2.0');
    assert.equal((await request(path, 'stale-review', body)).status, 409, 'a new report invalidates a stale UI disposition');
    const listing = await (await app.request(`/v1/projects/${project.id}/tasks/${parent.id}/assignments`, { headers })).json() as {
      conflicts: Array<{ status: string; disposition: unknown }> };
    assert.equal(listing.conflicts[0]?.status, 'unresolved');
    assert.equal(listing.conflicts[0]?.disposition, null);
  } finally { app.dispose(); store.close(); }
});

test('retry starts a clean attempt and clears the prior workspace proof without deleting reports', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-assignment-retry-'));
  const workspace = join(directory, 'workspace');
  mkdirSync(workspace);
  const identity = await captureWorkspaceDirectoryIdentity(workspace);
  assert.ok(identity);
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Fresh specialist attempts');
    const parent = store.createTask(project.id, 'Retry a failed check');
    const assignment = store.createAgentAssignment(project.id, parent.id, input(), 'retry-clean-proof');
    const running = store.transitionTask(project.id, assignment.childTaskId, assignment.childTask.revision, 'running');
    store.setTaskWorkspaceIdentity(project.id, running.id, identity);
    store.setTaskWorkspaceCompletionEvidence(project.id, running.id, 'Previous attempt workspace evidence.', [
      { kind: 'workspace.readText', path: 'docs/release notes.md', sha256: 'b'.repeat(64) }
    ]);
    store.recordAgentAssignmentResult(project.id, running.id, 'attempt-one', {
      evidence: 'First specialist report.', claims: []
    });
    const verifying = store.transitionTask(project.id, running.id, running.revision, 'verifying');
    store.transitionTask(project.id, verifying.id, verifying.revision, 'blocked',
      'Independent verification failed: the reported file no longer matches.');

    const retried = store.retryRejectedAgentAssignment(project.id, parent.id, assignment.id);
    assert.equal(retried.childTask.state, 'queued');
    assert.equal(retried.childTask.evidence, null);
    assert.deepEqual(retried.workspaceClaims, []);
    assert.equal(store.getTaskWorkspaceCompletionEvidence(project.id, assignment.childTaskId), undefined);
    assert.deepEqual(retried.results.map(result => result.claimState), ['reported']);
    assert.equal(store.getTaskPlan(project.id, assignment.childTaskId)?.revision, 2);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('assignment API is authenticated, project-scoped, idempotent, and cancellation reaches child tasks', async () => {
  const store = new Store(':memory:');
  const cancelled: string[] = [];
  const harness = { cancel: (taskId: string) => { cancelled.push(taskId); return true; } } as unknown as Harness;
  const app = createApi(store, token, undefined, undefined, harness);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const project = store.createProject('API assignments');
    const other = store.createProject('Other');
    const parent = store.createTask(project.id, 'Parent task');
    const path = `/v1/projects/${project.id}/tasks/${parent.id}/assignments`;
    assert.equal((await app.request(path)).status, 401);
    assert.equal((await app.request(`/v1/projects/${project.id}/tasks/missing/assignments`, { headers })).status, 404);
    assert.equal((await app.request(`/v1/projects/${other.id}/tasks/${parent.id}/assignments`, { headers })).status, 404);
    assert.equal((await app.request(path, { method: 'POST', headers, body: JSON.stringify(input()) })).status, 400,
      'idempotency key is required');
    assert.equal((await app.request(path, { method: 'POST', headers: { ...headers, 'Idempotency-Key': 'bad key' }, body: JSON.stringify(input()) })).status, 400);
    assert.equal((await app.request(path, { method: 'POST', headers: { ...headers, 'Idempotency-Key': 'bad-body' }, body: '{' })).status, 400);

    const create = (key: string, value: unknown = input()) => app.request(path, {
      method: 'POST', headers: { ...headers, 'Idempotency-Key': key }, body: JSON.stringify(value)
    });
    const first = await create('api-assignment');
    assert.equal(first.status, 201);
    const created = await first.json() as { assignment: { id: string; childTask: { id: string } }; created: boolean };
    assert.equal(created.created, true);
    assert.equal((await create('api-assignment')).status, 200);
    const replay = await (await create('api-assignment')).json() as typeof created;
    assert.equal(replay.assignment.id, created.assignment.id);
    assert.equal(replay.created, false);
    assert.equal((await create('api-assignment', input({ objective: 'Changed input' }))).status, 409);
    const listing = await (await app.request(path, { headers })).json() as { assignments: Array<{ childTask: { id: string } }>; canCreate: boolean; remaining: number };
    assert.equal(listing.assignments.length, 1);
    assert.equal(listing.assignments[0]?.childTask.id, created.assignment.childTask.id);
    assert.equal(listing.canCreate, true);
    assert.equal(listing.remaining, 7);

    const second = await (await create('api-running-child', input({ specialist: 'testing', objective: 'Run in progress' }))).json() as typeof created;
    const child = store.getTask(project.id, second.assignment.childTask.id)!;
    store.transitionTask(project.id, child.id, child.revision, 'running');
    const cancelResponse = await app.request(`/v1/projects/${project.id}/tasks/${parent.id}/cancel-run`, { method: 'POST', headers });
    assert.equal(cancelResponse.status, 200);
    assert.equal((await cancelResponse.json() as { cancellationRequested: boolean }).cancellationRequested, true);
    assert.deepEqual(cancelled, [child.id]);
    assert.equal(store.getTask(project.id, created.assignment.childTask.id)?.state, 'cancelled');
    assert.equal(store.getTask(project.id, child.id)?.state, 'running', 'running child is signalled but is not falsely reported cancelled before it stops');
  } finally { app.dispose(); store.close(); }
});
