import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import { Store } from '../src/storage.js';

const token = 'project-artifacts-test-token-00000000000000000000';

test('saved assistant Markdown becomes a durable, project-scoped artifact with safe preview and download', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-artifacts-'));
  const databasePath = join(directory, 'echa.db');
  let store = new Store(databasePath);
  const project = store.createProject('Artifact project');
  const otherProject = store.createProject('Foreign artifact project');
  const conversation = store.createConversation(project.id, 'Saved answer');
  const user = store.addMessage(project.id, conversation.id, 'user', 'Create a Markdown note.', 'artifact-user');
  const answerText = '# ECHA result\n\nThis is a **saved answer**.\n\n<img src=x onerror=alert(1)>\n';
  const answer = store.addMessage(project.id, conversation.id, 'assistant', answerText, 'artifact-assistant');
  const app = createApi(store, token);
  const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    assert.equal(Number((store.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), DATABASE_SCHEMA_VERSION);
    const unauthorized = await app.request(`/v1/projects/${project.id}/artifacts`);
    assert.equal(unauthorized.status, 401);

    const invalid = await app.request(`/v1/projects/${project.id}/artifacts/from-message`, {
      method: 'POST', headers: { ...auth, 'idempotency-key': 'artifact-invalid' },
      body: JSON.stringify({ conversationId: conversation.id, messageId: user.id, content: '<script>not accepted</script>' })
    });
    assert.equal(invalid.status, 400, 'Clients cannot replace server-owned assistant content or send extra fields.');
    const userSource = await app.request(`/v1/projects/${project.id}/artifacts/from-message`, {
      method: 'POST', headers: { ...auth, 'idempotency-key': 'artifact-user-source' },
      body: JSON.stringify({ conversationId: conversation.id, messageId: user.id })
    });
    assert.equal(userSource.status, 409, 'Only a saved assistant message can become an artifact.');

    const created = await app.request(`/v1/projects/${project.id}/artifacts/from-message`, {
      method: 'POST', headers: { ...auth, 'idempotency-key': 'artifact-create-1' },
      body: JSON.stringify({ conversationId: conversation.id, messageId: answer.id })
    });
    assert.equal(created.status, 201);
    const { artifact } = await created.json();
    assert.match(artifact.name, /^echa-response-[0-9a-f]{8}\.md$/);
    assert.equal(artifact.format, 'markdown');
    assert.equal(artifact.mediaType, 'text/markdown');
    assert.equal(artifact.content, answerText);
    assert.equal(artifact.version, 1);
    assert.equal(artifact.updatedAt, artifact.createdAt);
    assert.equal(Object.hasOwn(artifact, 'contentBytes'), false, 'Internal database byte fields must never cross the API boundary.');
    assert.equal(artifact.byteLength, Buffer.byteLength(answerText));
    assert.equal(artifact.sha256, (await import('node:crypto')).createHash('sha256').update(answerText).digest('hex'));

    const replay = await app.request(`/v1/projects/${project.id}/artifacts/from-message`, {
      method: 'POST', headers: { ...auth, 'idempotency-key': 'artifact-create-1' },
      body: JSON.stringify({ conversationId: conversation.id, messageId: answer.id })
    });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).artifact.id, artifact.id);
    const list = await app.request(`/v1/projects/${project.id}/artifacts`, { headers: auth });
    assert.equal(list.status, 200);
    const listed = await list.json();
    assert.equal(listed.artifacts.length, 1);
    assert.equal(listed.artifacts[0].version, 1);
    assert.equal(Object.hasOwn(listed.artifacts[0], 'content'), false, 'The bounded list returns metadata only.');

    const historyPath = `/v1/projects/${project.id}/artifacts/${artifact.id}/versions`;
    const history = await app.request(historyPath, { headers: auth });
    assert.equal(history.status, 200);
    assert.deepEqual((await history.json()).versions.map((version: { version: number }) => version.version), [1]);
    const oldVersion = await app.request(`${historyPath}/1`, { headers: auth });
    assert.equal((await oldVersion.json()).artifact.content, answerText);
    assert.equal((await app.request(`${historyPath}/1e0`, { headers: auth })).status, 400);

    const foreignRead = await app.request(`/v1/projects/${otherProject.id}/artifacts/${artifact.id}`, { headers: auth });
    assert.equal(foreignRead.status, 404);
    const foreignDelete = await app.request(`/v1/projects/${otherProject.id}/artifacts/${artifact.id}`, { method: 'DELETE', headers: auth });
    assert.equal(foreignDelete.status, 404, 'A project cannot delete another project’s artifact.');
    assert.equal(store.getProjectArtifact(project.id, artifact.id)?.content, answerText);
    const detail = await app.request(`/v1/projects/${project.id}/artifacts/${artifact.id}`, { headers: auth });
    assert.equal((await detail.json()).artifact.content, answerText);
    const download = await app.request(`/v1/projects/${project.id}/artifacts/${artifact.id}/download`, { headers: auth });
    assert.equal(download.status, 200);
    assert.equal(download.headers.get('content-type'), 'text/markdown; charset=utf-8');
    assert.equal(download.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(download.headers.get('content-disposition'), `attachment; filename="${artifact.name}"`);
    assert.equal(await download.text(), answerText);

    const updatedText = '# ECHA result\n\nThis answer now has an **edited revision**.\n';
    const saveInput = { content: updatedText, expectedVersion: 1, expectedSha256: artifact.sha256 };
    const save = await app.request(`/v1/projects/${project.id}/artifacts/${artifact.id}`, {
      method: 'PUT', headers: { ...auth, 'idempotency-key': 'artifact-edit-2' }, body: JSON.stringify(saveInput)
    });
    assert.equal(save.status, 201);
    const saved = await save.json();
    assert.equal(saved.created, true);
    assert.equal(saved.replayed, false);
    assert.equal(saved.artifact.content, updatedText);
    assert.equal(saved.artifact.version, 2);
    assert.equal(saved.artifact.updatedAt >= saved.artifact.createdAt, true);
    const updatedHistory = await app.request(historyPath, { headers: auth });
    assert.deepEqual((await updatedHistory.json()).versions.map((version: { version: number }) => version.version), [2, 1]);
    assert.equal((await app.request(`${historyPath}/1`, { headers: auth })).status, 200);
    const stale = await app.request(`/v1/projects/${project.id}/artifacts/${artifact.id}`, {
      method: 'PUT', headers: { ...auth, 'idempotency-key': 'artifact-edit-stale' }, body: JSON.stringify(saveInput)
    });
    assert.equal(stale.status, 409, 'A stale editor cannot replace a newer revision.');
    const replayedSave = await app.request(`/v1/projects/${project.id}/artifacts/${artifact.id}`, {
      method: 'PUT', headers: { ...auth, 'idempotency-key': 'artifact-edit-2' }, body: JSON.stringify(saveInput)
    });
    assert.equal(replayedSave.status, 200);
    assert.equal((await replayedSave.json()).replayed, true);
    const idempotencyConflict = await app.request(`/v1/projects/${project.id}/artifacts/${artifact.id}`, {
      method: 'PUT', headers: { ...auth, 'idempotency-key': 'artifact-edit-2' },
      body: JSON.stringify({ ...saveInput, content: `${updatedText}changed` })
    });
    assert.equal(idempotencyConflict.status, 409);
    const foreignHistory = await app.request(`/v1/projects/${otherProject.id}/artifacts/${artifact.id}/versions`, { headers: auth });
    assert.equal(foreignHistory.status, 404);
    const foreignSave = await app.request(`/v1/projects/${otherProject.id}/artifacts/${artifact.id}`, {
      method: 'PUT', headers: { ...auth, 'idempotency-key': 'foreign-edit' }, body: JSON.stringify({
        content: 'Foreign write attempt.', expectedVersion: 2, expectedSha256: saved.artifact.sha256
      })
    });
    assert.equal(foreignSave.status, 404);
    assert.deepEqual(store.events(project.id).filter(event => event.type.startsWith('artifact.')).map(event => event.type), ['artifact.created', 'artifact.updated']);

    app.dispose();
    store.close();
    store = new Store(databasePath);
    assert.equal(store.getProjectArtifact(project.id, artifact.id)?.content, updatedText, 'The latest artifact content survives a process restart.');
    assert.deepEqual(store.listProjectArtifactVersions(project.id, artifact.id)?.versions.map(version => version.version), [2, 1]);
    const restarted = createApi(store, token);
    const deleted = await restarted.request(`/v1/projects/${project.id}/artifacts/${artifact.id}`, { method: 'DELETE', headers: auth });
    assert.equal(deleted.status, 204);
    assert.equal(store.getProjectArtifact(project.id, artifact.id), undefined);
    assert.equal(Number((store.db.prepare('SELECT count(*) AS count FROM project_artifact_versions WHERE project_id=? AND artifact_id=?')
      .get(project.id, artifact.id) as { count: number }).count), 0, 'Deleting the artifact removes its project-scoped revisions.');
    assert.equal(store.events(project.id).filter(event => event.type.startsWith('artifact.')).at(-1)?.type, 'artifact.deleted');
    restarted.dispose();
  } finally {
    try { app.dispose(); } catch { /* The app can already be disposed after the restart check. */ }
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('artifact creation enforces local-only source lifecycle and the UTF-8 byte limit', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Artifact bounds');
    const conversation = store.createConversation(project.id, 'Oversized answer');
    const oversized = store.addMessage(project.id, conversation.id, 'assistant', '😀'.repeat(70_000), 'oversized-assistant');
    assert.throws(() => store.createProjectArtifactFromMessage(project.id, conversation.id, oversized.id, 'artifact-oversized'),
      /PROJECT_ARTIFACT_CONTENT_INVALID/);
    const temporary = store.createConversation(project.id, 'Temporary', null, true);
    const temporaryAnswer = store.addMessage(project.id, temporary.id, 'assistant', 'Do not persist this.', 'temporary-answer');
    assert.throws(() => store.createProjectArtifactFromMessage(project.id, temporary.id, temporaryAnswer.id, 'artifact-temporary'),
      /ARTIFACT_TEMPORARY_CONVERSATION_FORBIDDEN/);
    assert.equal(store.listProjectArtifacts(project.id)?.artifacts.length, 0);
  } finally { store.close(); }
});

test('concurrent artifact edits serialize, reject the stale writer, and replay an idempotent save safely', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Concurrent artifact edits');
    const conversation = store.createConversation(project.id, 'Concurrent edits');
    const message = store.addMessage(project.id, conversation.id, 'assistant', 'Original.', 'concurrent-artifact-source');
    const created = store.createProjectArtifactFromMessage(project.id, conversation.id, message.id, 'concurrent-artifact-create');
    assert.ok(created);
    const base = created.artifact;
    const inputs = [
      { content: 'First editor.', expectedVersion: base.version, expectedSha256: base.sha256 },
      { content: 'Second editor.', expectedVersion: base.version, expectedSha256: base.sha256 }
    ] as const;
    const results = await Promise.allSettled(inputs.map((input, index) => Promise.resolve().then(() =>
      store.saveProjectArtifactVersion(project.id, base.id, input, `concurrent-edit-${index}`))));
    assert.equal(results.filter(result => result.status === 'fulfilled' && result.value?.created).length, 1);
    const rejected = results.find(result => result.status === 'rejected');
    assert.equal(rejected?.status, 'rejected');
    if (rejected?.status === 'rejected') assert.match(String(rejected.reason), /PROJECT_ARTIFACT_VERSION_CONFLICT/u);
    const current = store.getProjectArtifact(project.id, base.id);
    assert.equal(current?.version, 2);
    assert.ok(current?.content === 'First editor.' || current?.content === 'Second editor.');
    assert.deepEqual(store.listProjectArtifactVersions(project.id, base.id)?.versions.map(version => version.version), [2, 1]);
    const winnerIndex = current?.content === 'First editor.' ? 0 : 1;
    const replay = store.saveProjectArtifactVersion(project.id, base.id, inputs[winnerIndex]!, `concurrent-edit-${winnerIndex}`);
    assert.equal(replay?.replayed, true);
    assert.equal(replay?.artifact.version, 2);
    assert.throws(() => store.saveProjectArtifactVersion(project.id, base.id,
      { ...inputs[winnerIndex]!, content: 'Reused with different contents.' }, `concurrent-edit-${winnerIndex}`), /IDEMPOTENCY_CONFLICT/u);
    const followup = store.saveProjectArtifactVersion(project.id, base.id, {
      content: 'Later editor.', expectedVersion: 2, expectedSha256: current!.sha256
    }, 'later-edit');
    assert.equal(followup?.artifact.version, 3);
    const stableReplay = store.saveProjectArtifactVersion(project.id, base.id, inputs[winnerIndex]!, `concurrent-edit-${winnerIndex}`);
    assert.equal(stableReplay?.replayed, true);
    assert.equal(stableReplay?.artifact.version, 2);
    assert.equal(stableReplay?.artifact.content, current?.content, 'A retry returns the exact revision created by its original request, even after later edits.');
    assert.deepEqual(store.events(project.id).filter(event => event.type.startsWith('artifact.')).map(event => event.type),
      ['artifact.created', 'artifact.updated', 'artifact.updated']);
  } finally { store.close(); }
});

test('schema 48 upgrades through schema 53 project artifacts without losing persisted conversations', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-artifact-migration-'));
  const databasePath = join(directory, 'echa.db');
  let store = new Store(databasePath);
  try {
    const project = store.createProject('Migration project');
    const conversation = store.createConversation(project.id, 'Existing messages');
    const message = store.addMessage(project.id, conversation.id, 'assistant', 'Existing answer.', 'before-migration');
    store.db.exec('DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX project_artifacts_project_created; DROP TABLE project_artifacts; PRAGMA user_version=48');
    store.close();
    store = new Store(databasePath);
    assert.equal(Number((store.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), DATABASE_SCHEMA_VERSION);
    assert.equal(store.listMessages(project.id, conversation.id)?.[0]?.content, message.content);
    assert.equal(store.listProjectArtifacts(project.id)?.artifacts.length, 0);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('schema 49 backfills a verified initial revision for existing project artifacts', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-artifact-version-migration-'));
  const databasePath = join(directory, 'echa.db');
  let store = new Store(databasePath);
  try {
    const project = store.createProject('Artifact version migration');
    const conversation = store.createConversation(project.id, 'Existing saved artifact');
    const message = store.addMessage(project.id, conversation.id, 'assistant', '# Before migration\n\nExisting content.\n', 'artifact-migration-source');
    const created = store.createProjectArtifactFromMessage(project.id, conversation.id, message.id, 'artifact-migration-key');
    assert.ok(created);
    const prior = created.artifact;
    store.db.exec(`DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP TABLE project_artifact_versions;
      DROP INDEX project_artifacts_project_identity;
      ALTER TABLE project_artifacts DROP COLUMN current_version;
      ALTER TABLE project_artifacts DROP COLUMN updated_at;
      PRAGMA user_version=49;`);
    store.close();
    store = new Store(databasePath);
    assert.equal(Number((store.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), DATABASE_SCHEMA_VERSION);
    const current = store.getProjectArtifact(project.id, prior.id);
    assert.equal(current?.content, prior.content);
    assert.equal(current?.sha256, prior.sha256);
    assert.equal(current?.version, 1);
    assert.equal(current?.updatedAt, prior.createdAt);
    assert.deepEqual(store.listProjectArtifactVersions(project.id, prior.id)?.versions.map(version => version.version), [1]);
    assert.equal(store.getProjectArtifactVersion(project.id, prior.id, 1)?.content, prior.content);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
