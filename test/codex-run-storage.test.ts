import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store } from '../src/storage.js';
import type { WorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

function setupStore(path = ':memory:') {
  const store = new Store(path);
  const project = store.createProject('Codex persistence');
  const task = store.createTask(project.id, 'Inspect the selected workspace');
  const identity: WorkspaceDirectoryIdentity = { path: join(tmpdir(), 'private-echa-workspace'), device: '12', inode: '34' };
  store.transitionTask(project.id, task.id, task.revision, 'running');
  store.setTaskWorkspaceIdentity(project.id, task.id, identity);
  return { store, project, task, identity };
}

test('schema migration 27 persists cloud-assisted Codex run state with only a workspace fingerprint', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-codex-run-persist-'));
  const workspace = join(directory, 'private-echa-workspace');
  mkdirSync(workspace);
  const dbPath = join(directory, 'store.db');
  const migrationSource = new Store(dbPath);
  let projectId = '';
  let taskId = '';
  let identity: WorkspaceDirectoryIdentity;
  let completedRunId = '';
  try {
    const project = migrationSource.createProject('Durable Codex runs');
    const task = migrationSource.createTask(project.id, 'Inspect the selected workspace');
    projectId = project.id;
    taskId = task.id;
    identity = { path: workspace, device: '12', inode: '34' };
    migrationSource.transitionTask(project.id, task.id, task.revision, 'running');
    migrationSource.setTaskWorkspaceIdentity(project.id, task.id, identity);
    migrationSource.db.exec(`DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX codex_runs_single_active_task; DROP INDEX codex_runs_project_task_attempt;
      DROP TABLE codex_runs; DROP INDEX tasks_id_project; DROP INDEX IF EXISTS agent_assignment_conflict_reviews_current; DROP TABLE IF EXISTS agent_assignment_conflict_reviews; DROP TABLE IF EXISTS agent_supervisor_child_retries; DROP TABLE IF EXISTS agent_supervisor_run_child_snapshots; DROP TABLE IF EXISTS agent_assignment_attempt_counters; ALTER TABLE agent_supervisor_run_children DROP COLUMN plan_revision; DROP INDEX IF EXISTS agent_supervisor_syntheses_one_active; DROP INDEX IF EXISTS agent_supervisor_syntheses_source; DROP TABLE IF EXISTS agent_supervisor_syntheses; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_one_approved; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_source; DROP TABLE IF EXISTS agent_supervisor_parent_recoveries; DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=26`);
  } finally { migrationSource.close(); }

  const first = new Store(dbPath);
  try {
    assert.ok(first.getTask(projectId, taskId), 'migration preserves the pre-existing task');

    const run = first.createCodexRun(projectId, taskId, identity);
    completedRunId = run.id;
    assert.equal((first.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
    assert.equal(run.privacy, 'cloud-assisted');
    assert.match(run.workspaceFingerprint, /^[a-f0-9]{64}$/u);
    assert.notEqual(run.workspaceFingerprint, identity.path);
    assert.equal(run.attempt, 1);
    assert.equal(run.state, 'starting');

    first.updateCodexRun(projectId, taskId, run.id, 'thread-started', { threadId: 'thread_private_id' });
    first.updateCodexRun(projectId, taskId, run.id, 'turn-starting');
    first.updateCodexRun(projectId, taskId, run.id, 'running', { turnId: 'turn_private_id' });
    first.recordCodexApprovalDeclined(projectId, taskId, run.id);
    const completed = first.updateCodexRun(projectId, taskId, run.id, 'completed');
    assert.equal(completed.state, 'completed');
    assert.equal(Date.parse(completed.updatedAt) >= Date.parse(completed.createdAt), true);

    const codexEvents = first.events(projectId).filter(event => event.type.startsWith('codex.'));
    assert.deepEqual(codexEvents.map(event => event.type), [
      'codex.run-state', 'codex.run-state', 'codex.run-state', 'codex.run-state', 'codex.approval-declined', 'codex.run-state'
    ]);
    const serializedEvents = JSON.stringify(codexEvents);
    assert.equal(serializedEvents.includes(identity.path), false);
    assert.equal(serializedEvents.includes('thread_private_id'), false);
    assert.equal(serializedEvents.includes('turn_private_id'), false);
    assert.equal(serializedEvents.includes('Inspect the selected workspace'), false);
    for (const event of codexEvents) {
      const payload = event.payload as Record<string, unknown>;
      assert.equal('workspaceFingerprint' in payload, false);
      assert.equal('threadId' in payload, false);
      assert.equal('turnId' in payload, false);
      assert.equal('command' in payload, false);
      assert.equal('prompt' in payload, false);
    }
  } finally { first.close(); }

  try {
    const reopened = new Store(dbPath);
    try {
      assert.equal((reopened.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
      const persisted = reopened.listCodexRuns(projectId, taskId);
      assert.equal(persisted.length, 1);
      assert.equal(persisted[0]?.id, completedRunId);
      assert.equal(persisted[0]?.state, 'completed');
      assert.equal(persisted[0]?.privacy, 'cloud-assisted');
      assert.equal(persisted[0]?.workspaceFingerprint.length, 64);
      assert.equal(persisted[0]?.threadId, 'thread_private_id');
      assert.equal(persisted[0]?.turnId, 'turn_private_id');
    } finally { reopened.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('Codex run creation requires a running task and the exact persisted workspace identity', () => {
  const { store, project, task, identity } = setupStore();
  try {
    const queued = store.createTask(project.id, 'Queued task');
    assert.throws(() => store.createCodexRun(project.id, queued.id, identity), /TASK_NOT_RUNNING/u);
    assert.throws(() => store.createCodexRun(project.id, task.id, { ...identity, inode: '35' }), /TASK_WORKSPACE_IDENTITY_MISMATCH/u);

    const otherProject = store.createProject('Other project');
    const otherTask = store.createTask(otherProject.id, 'Other task');
    store.transitionTask(otherProject.id, otherTask.id, otherTask.revision, 'running');
    const otherIdentity = { ...identity, path: join(tmpdir(), 'other-private-workspace') };
    store.setTaskWorkspaceIdentity(otherProject.id, otherTask.id, otherIdentity);
    const run = store.createCodexRun(project.id, task.id, identity);

    assert.deepEqual(store.listCodexRuns(otherProject.id, task.id), [], 'a different project cannot list this task run');
    assert.throws(() => store.updateCodexRun(otherProject.id, otherTask.id, run.id, 'failed', { errorCode: 'CODEX_FAILURE' }), /CODEX_RUN_NOT_FOUND/u);
    assert.equal(store.listCodexRuns(project.id, task.id)[0]?.state, 'starting');
  } finally { store.close(); }
});

test('Codex run states, opaque IDs, attempts and active-run exclusion are validated', () => {
  const { store, project, task, identity } = setupStore();
  try {
    const run = store.createCodexRun(project.id, task.id, identity);
    assert.throws(() => store.createCodexRun(project.id, task.id, identity), /CODEX_RUN_ALREADY_ACTIVE/u);
    assert.throws(() => store.updateCodexRun(project.id, task.id, run.id, 'running', { threadId: 'thread-a', turnId: 'turn-a' }), /INVALID_CODEX_RUN_TRANSITION/u);
    assert.throws(() => store.updateCodexRun(project.id, task.id, run.id, 'thread-started'), /CODEX_THREAD_ID_REQUIRED/u);
    assert.equal(store.listCodexRuns(project.id, task.id)[0]?.state, 'starting');

    store.updateCodexRun(project.id, task.id, run.id, 'thread-started', { threadId: 'thread-a' });
    assert.throws(() => store.updateCodexRun(project.id, task.id, run.id, 'running'), /INVALID_CODEX_RUN_TRANSITION/u);
    store.updateCodexRun(project.id, task.id, run.id, 'turn-starting');
    assert.throws(() => store.updateCodexRun(project.id, task.id, run.id, 'running'), /CODEX_TURN_ID_REQUIRED/u);
    assert.throws(() => store.updateCodexRun(project.id, task.id, run.id, 'running', { turnId: 'turn-a', threadId: 'thread-b' }), /CODEX_THREAD_ID_CONFLICT/u);
    store.updateCodexRun(project.id, task.id, run.id, 'running', { turnId: 'turn-a' });
    store.updateCodexRun(project.id, task.id, run.id, 'completed');
    assert.throws(() => store.updateCodexRun(project.id, task.id, run.id, 'failed', { errorCode: 'CODEX_FAILED' }), /INVALID_CODEX_RUN_TRANSITION/u);

    const retry = store.createCodexRun(project.id, task.id, identity);
    assert.equal(retry.attempt, 2);
    const failed = store.updateCodexRun(project.id, task.id, retry.id, 'failed', { errorCode: 'CODEX_REQUEST_TIMEOUT' });
    assert.equal(failed.errorCode, 'CODEX_REQUEST_TIMEOUT');
    assert.throws(() => store.updateCodexRun(project.id, task.id, retry.id, 'failed', { errorCode: 'C:\\private\\prompt.txt' }), /INVALID_CODEX_RUN_ERROR_CODE/u);
    assert.throws(() => store.updateCodexRun(project.id, task.id, retry.id, 'failed', { errorCode: 'lowercase' }), /INVALID_CODEX_RUN_ERROR_CODE/u);
    assert.throws(() => store.updateCodexRun(project.id, task.id, retry.id, 'failed', { errorCode: 'CODEX_FAILED', extra: 'raw output' } as never), /INVALID_CODEX_RUN_UPDATE/u);
    assert.throws(() => store.updateCodexRun(project.id, task.id, retry.id, 'running'), /INVALID_CODEX_RUN_TRANSITION/u);

    const third = store.createCodexRun(project.id, task.id, identity);
    const unknown = store.updateCodexRun(project.id, task.id, third.id, 'unknown', { errorCode: 'CODEX_OUTCOME_UNKNOWN' });
    assert.equal(unknown.state, 'unknown');
    assert.throws(() => store.createCodexRun(project.id, task.id, identity), /CODEX_RUN_ALREADY_ACTIVE/u,
      'an unknown remote outcome stays quarantined to prevent duplicate Codex inference');
  } finally { store.close(); }
});

test('Codex approval decline is recorded only for the active run and identity changes invalidate writes', () => {
  const { store, project, task, identity } = setupStore();
  try {
    const run = store.createCodexRun(project.id, task.id, identity);
    assert.throws(() => store.recordCodexApprovalDeclined(project.id, task.id, run.id), /CODEX_RUN_NOT_ACTIVE/u);
    store.updateCodexRun(project.id, task.id, run.id, 'thread-started', { threadId: 'thread-a' });
    store.updateCodexRun(project.id, task.id, run.id, 'turn-starting');
    store.recordCodexApprovalDeclined(project.id, task.id, run.id);
    assert.equal(store.events(project.id).filter(event => event.type === 'codex.approval-declined').length, 1);

    store.deleteTaskWorkspaceIdentity(project.id, task.id);
    // Releasing the execution binding does not release the durable requirement.
    assert.throws(() => store.setTaskWorkspaceIdentity(project.id, task.id, { ...identity, inode: '999' }),
      /TASK_WORKSPACE_IDENTITY_MISMATCH/u);
    assert.equal(store.getTaskWorkspaceIdentity(project.id, task.id), undefined);
    assert.throws(() => store.updateCodexRun(project.id, task.id, run.id, 'running', { turnId: 'turn-a' }), /CODEX_RUN_WORKSPACE_IDENTITY_MISMATCH/u);
    assert.throws(() => store.recordCodexApprovalDeclined(project.id, task.id, run.id), /CODEX_RUN_WORKSPACE_IDENTITY_MISMATCH/u);
    // Simulate a corrupted binding to check the Codex run's independent fingerprint guard.
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    store.db.prepare('UPDATE task_workspace_bindings SET inode_id=? WHERE project_id=? AND task_id=?').run('999', project.id, task.id);
    assert.throws(() => store.updateCodexRun(project.id, task.id, run.id, 'running', { turnId: 'turn-a' }), /CODEX_RUN_WORKSPACE_IDENTITY_MISMATCH/u);
    assert.throws(() => store.recordCodexApprovalDeclined(project.id, task.id, run.id), /CODEX_RUN_WORKSPACE_IDENTITY_MISMATCH/u);
  } finally { store.close(); }
});
