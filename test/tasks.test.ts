import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store } from '../src/storage.js';

test('task transitions enforce evidence, revision and terminal state', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('One');
    const task = store.createTask(project.id, 'Implement feature', 'run-1');
    assert.equal(store.createTask(project.id, 'Implement feature', 'run-1').id, task.id);
    assert.throws(() => store.createTask(project.id, 'Different', 'run-1'), /IDEMPOTENCY_CONFLICT/);
    assert.throws(() => store.transitionTask(project.id, task.id, 0, 'completed', 'done'), /INVALID_TRANSITION/);
    const running = store.transitionTask(project.id, task.id, 0, 'running');
    assert.equal(running.revision, 1);
    assert.throws(() => store.transitionTask(project.id, task.id, 0, 'verifying'), /REVISION_CONFLICT/);
    const verifying = store.transitionTask(project.id, task.id, 1, 'verifying');
    assert.throws(() => store.transitionTask(project.id, task.id, 2, 'completed', 'model says it worked'), /VERIFICATION_REQUIRED/);
    assert.throws(() => store.transitionTask(project.id, task.id, 2, 'completed'), /VERIFICATION_REQUIRED/);
    assert.throws(() => store.transitionTask(project.id, task.id, 0, 'completed', 'verified:forged'), /REVISION_CONFLICT/);
    assert.throws(() => store.transitionTask(project.id, task.id, 2, 'completed', 'verified:forged'), /VERIFICATION_REQUIRED/);
    assert.throws(() => store.completeTaskAfterVerification(project.id, task.id, 2, 'verified:forged', 'workspace'), /INVALID_VERIFICATION_ATTESTATION/);
    const completed = store.completeTaskAfterVerification(project.id, task.id, 2, 'verified:test log #1', 'specialist-review');
    assert.equal(completed.evidence, 'verified:test log #1');
    assert.equal(completed.revision, 3);
    assert.throws(() => store.transitionTask(project.id, task.id, 3, 'running'), /INVALID_TRANSITION/);
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'task.transitioned').map(event => (event.payload as { to: string }).to),
      ['running', 'verifying', 'completed']);
    assert.equal(verifying.state, 'verifying');
    const verification = store.events(project.id).find(event => event.type === 'task.verification-recorded')?.payload as {
      taskId: string; method: string; verifiedRevision: number; completedRevision: number; evidenceSha256: string;
    };
    assert.deepEqual({ ...verification, evidenceSha256: undefined }, {
      taskId: task.id, method: 'specialist-review', verifiedRevision: 2, completedRevision: 3, evidenceSha256: undefined
    });
    assert.equal(verification.evidenceSha256, createHash('sha256').update('verified:test log #1').digest('hex'));
  } finally { store.close(); }
});

test('task state survives restart and project boundaries', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-task-'));
  const path = join(directory, 'store.db');
  try {
    const first = new Store(path);
    const alpha = first.createProject('Alpha');
    const beta = first.createProject('Beta');
    const task = first.createTask(alpha.id, 'Resume me');
    first.transitionTask(alpha.id, task.id, 0, 'running');
    first.close();
    const second = new Store(path);
    assert.equal(second.getTask(alpha.id, task.id)?.state, 'running');
    assert.equal(second.getTask(beta.id, task.id), undefined);
    assert.deepEqual(second.listTasks(beta.id), []);
    second.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('durable task lease is owner scoped, renewable, and removed on terminal transition', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-task-lease-'));
  const path = join(directory, 'store.db');
  const owner = new Store(path, 'owner-a');
  const observer = new Store(path, 'owner-b');
  try {
    const project = owner.createProject('Leased');
    const other = owner.createProject('Other');
    const queued = owner.createTask(project.id, 'Run once');
    const claim = owner.claimNextTaskLease(project.id);
    assert.equal(claim?.task.id, queued.id);
    assert.equal(claim?.task.state, 'running');
    assert.equal(owner.claimNextTaskLease(project.id), undefined);
    assert.equal(observer.renewTaskRunLease(project.id, queued.id, claim!.leaseId), false);
    assert.equal(owner.renewTaskRunLease(other.id, queued.id, claim!.leaseId), false);
    assert.equal(owner.renewTaskRunLease(project.id, queued.id, 'wrong-claim'), false);
    assert.equal(owner.renewTaskRunLease(project.id, queued.id, claim!.leaseId), true);
    assert.equal(observer.releaseTaskRunLease(project.id, queued.id, claim!.leaseId), false);
    assert.deepEqual(observer.reconcileInterruptedExecution(), { uncertainEffects: 0, blockedTasks: 0 });
    assert.equal(observer.getTask(project.id, queued.id)?.state, 'running');
    owner.transitionTask(project.id, queued.id, claim!.task.revision, 'verifying');
    assert.equal(owner.renewTaskRunLease(project.id, queued.id, claim!.leaseId), false);
    assert.equal(owner.releaseTaskRunLease(project.id, queued.id, claim!.leaseId), false);
  } finally { observer.close(); owner.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('queued tasks can be paused and resumed without allowing a second worker claim', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-task-pause-'));
  const path = join(directory, 'store.db');
  const owner = new Store(path, 'owner-a');
  const observer = new Store(path, 'owner-b');
  try {
    const project = owner.createProject('Paused queue');
    const task = owner.createTask(project.id, 'Wait until resumed');
    const paused = owner.transitionTask(project.id, task.id, task.revision, 'paused');
    assert.equal(paused.state, 'paused');
    assert.equal(paused.revision, task.revision + 1);
    assert.equal(observer.getTask(project.id, task.id)?.state, 'paused', 'a separate store observes the durable pause');
    assert.equal(owner.claimNextTaskLease(project.id), undefined, 'the queue cannot claim a paused task');
    assert.equal(observer.claimTaskRunLease(project.id, task.id), undefined, 'an exact task claim cannot bypass the pause');
    assert.throws(() => observer.transitionTask(project.id, task.id, task.revision, 'queued'), /REVISION_CONFLICT/);
    assert.throws(() => observer.transitionTask(project.id, task.id, paused.revision, 'running'), /INVALID_TRANSITION/);

    const resumed = observer.transitionTask(project.id, task.id, paused.revision, 'queued');
    assert.equal(resumed.state, 'queued');
    assert.equal(resumed.revision, paused.revision + 1);
    const claim = owner.claimTaskRunLease(project.id, task.id);
    assert.equal(claim?.task.id, task.id, 'resumed work can be claimed normally');
    assert.equal(claim?.task.state, 'running');
    assert.deepEqual(owner.events(project.id).filter(event => event.type === 'task.transitioned')
      .map(event => (event.payload as { from: string; to: string }).to), ['paused', 'queued', 'running']);
  } finally { observer.close(); owner.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('paused tasks can be cancelled and assigned children cannot be paused or resumed', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Pause boundaries');
    const queued = store.createTask(project.id, 'Cancel while paused');
    const paused = store.transitionTask(project.id, queued.id, queued.revision, 'paused');
    assert.equal(store.transitionTask(project.id, paused.id, paused.revision, 'cancelled').state, 'cancelled');

    const parent = store.createTask(project.id, 'Coordinate work');
    const assignment = store.createAgentAssignment(project.id, parent.id, {
      specialist: 'review', objective: 'Review a bounded result', acceptance: 'Return an independent review'
    }, 'pause-supervisor-child');
    assert.throws(() => store.transitionTask(project.id, assignment.childTaskId, assignment.childTask.revision, 'paused'),
      /TASK_SUPERVISOR_MANAGED/, 'an undispatched specialist assignment cannot be paused');
    store.createAgentSupervisorRun(project.id, parent.id, 'pause-supervisor-run');
    assert.throws(() => store.transitionTask(project.id, assignment.childTaskId, assignment.childTask.revision, 'paused'),
      /TASK_SUPERVISOR_MANAGED/);
    store.db.prepare("UPDATE tasks SET state='paused',revision=revision+1 WHERE project_id=? AND id=?")
      .run(project.id, assignment.childTaskId);
    const pausedChild = store.getTask(project.id, assignment.childTaskId)!;
    assert.throws(() => store.transitionTask(project.id, pausedChild.id, pausedChild.revision, 'queued'), /TASK_SUPERVISOR_MANAGED/);
  } finally { store.close(); }
});

test('schema 50 snapshot migration preserves supervisor rows and accepts the paused state', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-task-pause-migration-'));
  const path = join(directory, 'store.db');
  try {
    const old = new Store(path);
    const project = old.createProject('Snapshot migration');
    const parent = old.createTask(project.id, 'Preserve supervisor snapshot');
    const pausable = old.createTask(project.id, 'Pause this ordinary task after migration');
    const assignment = old.createAgentAssignment(project.id, parent.id, {
      specialist: 'research', objective: 'Inspect one source', acceptance: 'Record the source and evidence'
    }, 'pause-snapshot-assignment');
    const run = old.createAgentSupervisorRun(project.id, parent.id, 'pause-snapshot-run').run;
    const child = run.children.find(item => item.childTaskId === assignment.childTaskId)!;
    old.db.exec(`DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique;
      DROP TABLE agent_supervisor_run_child_snapshots;
      CREATE TABLE agent_supervisor_run_child_snapshots (
        run_id TEXT NOT NULL,
        assignment_id TEXT NOT NULL,
        task_state TEXT NOT NULL CHECK(task_state IN ('queued','running','waiting','verifying','completed','failed','blocked','cancelled','recovering')),
        snapshot_at TEXT NOT NULL,
        PRIMARY KEY(run_id,assignment_id),
        FOREIGN KEY(run_id,assignment_id) REFERENCES agent_supervisor_run_children(run_id,assignment_id) ON DELETE CASCADE
      );
      PRAGMA user_version=50;
    `);
    old.db.prepare(`INSERT INTO agent_supervisor_run_child_snapshots(run_id,assignment_id,task_state,snapshot_at)
      VALUES(?,?,'queued',?)`).run(run.id, child.assignmentId, '2026-01-01T00:00:00.000Z');
    old.close();

    const migrated = new Store(path);
    try {
      assert.equal((migrated.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
      const preserved = migrated.db.prepare(`SELECT task_state AS taskState,snapshot_at AS snapshotAt
        FROM agent_supervisor_run_child_snapshots WHERE run_id=? AND assignment_id=?`).get(run.id, child.assignmentId) as
          { taskState: string; snapshotAt: string } | undefined;
      assert.equal(preserved?.taskState, 'queued');
      assert.equal(preserved?.snapshotAt, '2026-01-01T00:00:00.000Z');
      const pausedTask = migrated.transitionTask(project.id, pausable.id, pausable.revision, 'paused');
      assert.equal(pausedTask.state, 'paused', 'schema 51 accepts a persisted paused task record');
      migrated.db.prepare(`UPDATE agent_supervisor_run_child_snapshots SET task_state='paused'
        WHERE run_id=? AND assignment_id=?`).run(run.id, child.assignmentId);
      assert.equal((migrated.db.prepare(`SELECT task_state AS taskState FROM agent_supervisor_run_child_snapshots
        WHERE run_id=? AND assignment_id=?`).get(run.id, child.assignmentId) as { taskState: string }).taskState, 'paused');
      assert.deepEqual(migrated.db.prepare('PRAGMA foreign_key_check').all(), []);
      assert.equal(migrated.getAgentSupervisorRun(project.id, parent.id, run.id)?.children[0]?.taskState, 'queued');
    } finally { migrated.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('expired task lease quarantines pending effects and interrupted plan steps once', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-task-lease-expired-'));
  const path = join(directory, 'store.db');
  const owner = new Store(path, 'owner-a');
  try {
    const project = owner.createProject('Expired lease');
    const task = owner.createTask(project.id, 'Plan work');
    const plan = owner.saveTaskPlan(project.id, task.id, 0, { steps: [
      { id: 'a', objective: 'First', acceptance: 'Done', dependsOn: [] }
    ] });
    const claim = owner.claimNextTaskLease(project.id)!;
    const effect = owner.claimToolEffect(project.id, task.id, 'fixture.action', 'hash', 'once');
    assert.ok(owner.claimToolEffectOutboxDispatch(effect.id, 'interrupted-worker'));
    owner.claimTaskPlanStep(project.id, task.id, plan.revision, 'a');
    const observer = new Store(path, 'owner-b');
    try {
      assert.deepEqual(observer.reconcileInterruptedExecution(), { uncertainEffects: 0, blockedTasks: 0 });
      assert.equal(observer.getToolEffect(task.id, 'once')?.state, 'pending');
      assert.equal(observer.getTaskPlanReadiness(project.id, task.id)?.readiness.get('a'), 'running');
      observer.db.prepare('UPDATE task_run_leases SET expires_at=? WHERE task_id=?')
        .run('2000-01-01T00:00:00.000Z', task.id);
      assert.equal(owner.renewTaskRunLease(project.id, task.id, claim.leaseId), false);
      assert.deepEqual(observer.reconcileInterruptedExecution(), { uncertainEffects: 1, blockedTasks: 1 });
      assert.equal(observer.getToolEffect(task.id, 'once')?.state, 'uncertain');
      assert.equal(observer.getTaskPlanReadiness(project.id, task.id)?.readiness.get('a'), 'failed');
      assert.equal(observer.getTask(project.id, task.id)?.state, 'blocked');
      assert.equal(observer.releaseTaskRunLease(project.id, task.id, claim.leaseId), false);
      assert.deepEqual(observer.reconcileInterruptedExecution(), { uncertainEffects: 0, blockedTasks: 0 });
      assert.equal(observer.events(project.id).filter(event => event.type === 'task.plan-step-interrupted').length, 1);
      assert.equal(effect.state, 'pending');
    } finally { observer.close(); }
  } finally { owner.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('workspace approvals bind exact proposal and expire or revoke', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Approval'); const task = store.createTask(project.id, 'Review edit');
    store.transitionTask(project.id, task.id, 0, 'running');
    const original = 'a'.repeat(64); const updated = 'b'.repeat(64);
    const id = store.grantApproval(project.id, task.id, 'workspace.write', new Date(Date.now() + 60_000).toISOString(), 'src/app.ts', original, updated);
    assert.equal(store.hasApprovalId(task.id, id, 'workspace.write', 'src/app.ts', original, updated), true);
    assert.equal(store.hasApprovalId(task.id, id, 'workspace.write', 'src/app.ts', original, 'c'.repeat(64)), false);
    assert.equal(store.revokeApproval(project.id, task.id, 'workspace.write'), 1);
    assert.equal(store.hasApprovalId(task.id, id, 'workspace.write', 'src/app.ts', original, updated), false);
  } finally { store.close(); }
});

test('migration from schema 1 retains existing projects', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-migrate-'));
  const path = join(directory, 'store.db');
  try {
    const first = new Store(path);
    const project = first.createProject('Old project');
    first.db.exec('DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX codex_runs_single_active_task; DROP INDEX codex_runs_project_task_attempt; DROP TABLE codex_runs; DROP INDEX tasks_id_project; DROP TABLE message_feedback_operations; DROP TABLE message_feedback; DROP TABLE message_attachments; DROP TABLE conversation_attachments; DROP TABLE task_workspace_bindings; DROP TABLE project_plugins; DROP TABLE knowledge_fts; DROP TABLE IF EXISTS knowledge_semantic_chunks; DROP TABLE IF EXISTS knowledge_semantic_indexes; DROP TABLE knowledge_documents; DROP TABLE knowledge_roots; DROP TABLE memory_capture_jobs; DROP TABLE memory_preferences; DROP TABLE terminal_session_events; DROP TABLE terminal_sessions; DROP TABLE memories; DROP TABLE terminal_approvals; DROP TABLE patch_proposals; DROP TABLE approvals; DROP TABLE tool_effects; DROP TABLE task_run_leases; DROP TABLE task_plan_step_runs; DROP TABLE task_plan_revisions; DROP TABLE tasks; DROP INDEX conversations_temporary_expiry; DROP INDEX conversations_project_lifecycle; DROP TRIGGER IF EXISTS active_message_search_message_insert; DROP TRIGGER IF EXISTS active_message_search_message_update; DROP TRIGGER IF EXISTS active_message_search_conversation_update; DROP TRIGGER IF EXISTS active_message_search_insert; DROP TRIGGER IF EXISTS active_message_search_delete; DROP TABLE IF EXISTS active_message_search_fts; DROP TABLE IF EXISTS active_message_search_documents; ALTER TABLE conversations DROP COLUMN expires_at; ALTER TABLE conversations DROP COLUMN is_temporary; ALTER TABLE conversations DROP COLUMN deleted_at; DROP INDEX conversations_project_archive_created; ALTER TABLE conversations DROP COLUMN archived_at; DROP TABLE message_citations; DROP INDEX IF EXISTS agent_assignment_conflict_reviews_current; DROP TABLE IF EXISTS agent_assignment_conflict_reviews; DROP TABLE IF EXISTS agent_supervisor_child_retries; DROP TABLE IF EXISTS agent_supervisor_run_child_snapshots; DROP TABLE IF EXISTS agent_assignment_attempt_counters; ALTER TABLE agent_supervisor_run_children DROP COLUMN plan_revision; DROP INDEX IF EXISTS agent_supervisor_syntheses_one_active; DROP INDEX IF EXISTS agent_supervisor_syntheses_source; DROP TABLE IF EXISTS agent_supervisor_syntheses; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_one_approved; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_source; DROP TABLE IF EXISTS agent_supervisor_parent_recoveries; DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=1');
    first.close();
    const second = new Store(path);
    assert.equal(second.getProject(project.id)?.name, 'Old project');
    assert.equal((second.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
    assert.equal(second.createTask(project.id, 'New task').state, 'queued');
    second.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('schema 19 task data migrates through schema 28 while preserving leases and conversations', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-lease-migration-'));
  const path = join(directory, 'store.db');
  try {
    const old = new Store(path);
    const project = old.createProject('Older task');
    const task = old.createTask(project.id, 'Preserve task');
    old.db.exec('DROP TRIGGER IF EXISTS active_message_search_message_insert; DROP TRIGGER IF EXISTS active_message_search_message_update; DROP TRIGGER IF EXISTS active_message_search_conversation_update; DROP TRIGGER IF EXISTS active_message_search_insert; DROP TRIGGER IF EXISTS active_message_search_delete; DROP TABLE IF EXISTS active_message_search_fts; DROP TABLE IF EXISTS active_message_search_documents; DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX codex_runs_single_active_task; DROP INDEX codex_runs_project_task_attempt; DROP TABLE codex_runs; DROP INDEX tasks_id_project; DROP TABLE message_feedback_operations; DROP TABLE message_feedback; DROP TABLE message_attachments; DROP TABLE conversation_attachments; DROP TABLE task_run_leases; DROP INDEX conversations_temporary_expiry; DROP INDEX conversations_project_lifecycle; ALTER TABLE conversations DROP COLUMN expires_at; ALTER TABLE conversations DROP COLUMN is_temporary; ALTER TABLE conversations DROP COLUMN deleted_at; DROP INDEX conversations_project_archive_created; ALTER TABLE conversations DROP COLUMN archived_at; DROP TABLE message_citations; DROP INDEX IF EXISTS agent_assignment_conflict_reviews_current; DROP TABLE IF EXISTS agent_assignment_conflict_reviews; DROP TABLE IF EXISTS agent_supervisor_child_retries; DROP TABLE IF EXISTS agent_supervisor_run_child_snapshots; DROP TABLE IF EXISTS agent_assignment_attempt_counters; ALTER TABLE agent_supervisor_run_children DROP COLUMN plan_revision; DROP INDEX IF EXISTS agent_supervisor_syntheses_one_active; DROP INDEX IF EXISTS agent_supervisor_syntheses_source; DROP TABLE IF EXISTS agent_supervisor_syntheses; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_one_approved; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_source; DROP TABLE IF EXISTS agent_supervisor_parent_recoveries; DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=19');
    old.close();
    const migrated = new Store(path);
    try {
      assert.equal((migrated.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
      assert.equal(migrated.getTask(project.id, task.id)?.objective, 'Preserve task');
      assert.equal(migrated.claimNextTaskLease(project.id)?.task.id, task.id);
    } finally { migrated.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('schema 20 archive migration preserves populated project conversation, event, memory and capture data across restart', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-conversation-archive-migration-'));
  const path = join(directory, 'store.db');
  let original: Store | undefined;
  let migrated: Store | undefined;
  let restarted: Store | undefined;
  let restored: Store | undefined;
  try {
    original = new Store(path);
    const project = original.createProject('Archive migration project');
    original.setMemorySettings(project.id, { autoCaptureEnabled: true, retentionDays: 365 });
    const parent = original.createConversation(project.id, 'Parent conversation');
    const parentMessage = original.addMessage(project.id, parent.id, 'user', 'Preserve parent message');
    const child = original.createConversation(project.id, 'Child branch', parent.id);
    const childMessage = original.addMessage(project.id, child.id, 'assistant', 'Preserve child message');
    const memory = original.createMemory(project.id, 'Preserve project memory', 'migration fixture');
    const originalEvents = original.events(project.id).map(event => ({ type: event.type, payload: event.payload }));
    const jobCount = Number((original.db.prepare('SELECT COUNT(*) AS count FROM memory_capture_jobs WHERE project_id=?').get(project.id) as { count: number }).count);
    assert.equal(jobCount, 1);
    original.close(); original = undefined;

    const legacy = new DatabaseSync(path);
    legacy.exec('DROP TRIGGER IF EXISTS active_message_search_message_insert; DROP TRIGGER IF EXISTS active_message_search_message_update; DROP TRIGGER IF EXISTS active_message_search_conversation_update; DROP TRIGGER IF EXISTS active_message_search_insert; DROP TRIGGER IF EXISTS active_message_search_delete; DROP TABLE IF EXISTS active_message_search_fts; DROP TABLE IF EXISTS active_message_search_documents; DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX codex_runs_single_active_task; DROP INDEX codex_runs_project_task_attempt; DROP TABLE codex_runs; DROP INDEX tasks_id_project; DROP TABLE message_feedback_operations; DROP TABLE message_feedback; DROP TABLE message_attachments; DROP TABLE conversation_attachments; DROP INDEX conversations_temporary_expiry; DROP INDEX conversations_project_lifecycle; ALTER TABLE conversations DROP COLUMN expires_at; ALTER TABLE conversations DROP COLUMN is_temporary; ALTER TABLE conversations DROP COLUMN deleted_at; DROP INDEX conversations_project_archive_created; ALTER TABLE conversations DROP COLUMN archived_at; DROP TABLE message_citations; DROP INDEX IF EXISTS agent_assignment_conflict_reviews_current; DROP TABLE IF EXISTS agent_assignment_conflict_reviews; DROP TABLE IF EXISTS agent_supervisor_child_retries; DROP TABLE IF EXISTS agent_supervisor_run_child_snapshots; DROP TABLE IF EXISTS agent_assignment_attempt_counters; ALTER TABLE agent_supervisor_run_children DROP COLUMN plan_revision; DROP INDEX IF EXISTS agent_supervisor_syntheses_one_active; DROP INDEX IF EXISTS agent_supervisor_syntheses_source; DROP TABLE IF EXISTS agent_supervisor_syntheses; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_one_approved; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_source; DROP TABLE IF EXISTS agent_supervisor_parent_recoveries; DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=20');
    legacy.close();

    migrated = new Store(path);
    assert.equal((migrated.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
    assert.equal(migrated.getProject(project.id)?.name, 'Archive migration project');
    assert.equal(migrated.getConversation(project.id, parent.id)?.archivedAt, null);
    assert.equal(migrated.getConversation(project.id, child.id)?.parentId, parent.id);
    assert.equal(migrated.getConversation(project.id, child.id)?.archivedAt, null);
    assert.equal(migrated.listMessages(project.id, parent.id)?.[0]?.id, parentMessage.id);
    assert.equal(migrated.listMessages(project.id, child.id)?.at(-1)?.id, childMessage.id);
    assert.equal(migrated.listMemories(project.id)?.some(item => item.id === memory.id), true);
    assert.equal(Number((migrated.db.prepare('SELECT COUNT(*) AS count FROM memory_capture_jobs WHERE project_id=?').get(project.id) as { count: number }).count), jobCount);
    assert.deepEqual(migrated.events(project.id).map(event => ({ type: event.type, payload: event.payload })), originalEvents);

    const archived = migrated.setConversationArchived(project.id, parent.id, true)!;
    assert.ok(archived.archivedAt);
    migrated.close(); migrated = undefined;
    restarted = new Store(path);
    assert.equal(restarted.getConversation(project.id, parent.id)?.archivedAt, archived.archivedAt);
    assert.equal(restarted.listConversations(project.id).some(item => item.id === parent.id), false);
    assert.equal(restarted.listConversations(project.id, true).some(item => item.id === parent.id), true);
    assert.equal(restarted.listConversations(project.id).some(item => item.id === child.id), true);
    assert.equal(restarted.getConversation(project.id, child.id)?.parentId, parent.id);
    assert.ok(restarted.setConversationArchived(project.id, parent.id, false));
    restarted.close(); restarted = undefined;
    restored = new Store(path);
    assert.equal(restored.getConversation(project.id, parent.id)?.archivedAt, null);
    assert.equal(restored.listConversations(project.id).some(item => item.id === parent.id), true);
  } finally {
    original?.close(); migrated?.close(); restarted?.close(); restored?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
