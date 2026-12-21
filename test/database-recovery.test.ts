import { randomBytes as fixtureRandomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { recoverDatabase } from '../src/database-recovery.js';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';
import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import { ChatStreamJournal } from '../src/chat-stream-journal.js';

test('recovery rejects missing or weakened recent privacy and artifact schemas', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echa-recovery-recent-schema-'));
  const path = join(dir, 'source.db'), source = new Store(path);
  const journal = new ChatStreamJournal(source.db);
  try {
    assert.ok((await recoverDatabase(path, join(dir, 'valid'))).endsWith('echa.db'));
    const index = source.db.prepare("SELECT sql FROM sqlite_schema WHERE type='index' AND name='agent_assignments_activity_order'").get() as { sql: string };
    source.db.exec('DROP INDEX agent_assignments_activity_order');
    await assert.rejects(recoverDatabase(path, join(dir, 'index')), /UNSUPPORTED_ECHA_DATABASE/u);
    source.db.exec(index.sql);
    assert.ok((await recoverDatabase(path, join(dir, 'restored-index'))).endsWith('echa.db'));
    source.db.exec('DROP TABLE forgotten_memory_families');
    await assert.rejects(recoverDatabase(path, join(dir, 'forgetting')), /UNSUPPORTED_ECHA_DATABASE/u);
    source.db.exec(`CREATE TABLE forgotten_memory_families(project_id TEXT NOT NULL,family_digest TEXT NOT NULL,
      through_sequence INTEGER NOT NULL,PRIMARY KEY(project_id,family_digest))`);
    await assert.rejects(recoverDatabase(path, join(dir, 'weakened')), /UNSUPPORTED_ECHA_DATABASE/u);
    assert.ok(!(await readdir(dir)).some(name => ['index', 'forgetting', 'weakened'].includes(name)));
  } finally { journal.dispose(); source.close(); }
});

test('recovery rejects journal frames without their cascading ownership relationship', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echa-recovery-journal-schema-'));
  const path = join(dir, 'source.db'), source = new Store(path);
  const journal = new ChatStreamJournal(source.db);
  try {
    source.db.exec(`DROP TABLE chat_stream_frames;
      CREATE TABLE chat_stream_frames(scope TEXT NOT NULL,id TEXT NOT NULL,sequence INTEGER NOT NULL,frame TEXT NOT NULL,
        PRIMARY KEY(scope,id,sequence))`);
    await assert.rejects(recoverDatabase(path, join(dir, 'invalid')), /UNSUPPORTED_ECHA_DATABASE/u);
    assert.ok(!(await readdir(dir)).includes('invalid'));
  } finally { journal.dispose(); source.close(); }
});

test('historical backups require tables already introduced at their declared version', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echa-recovery-versioned-'));
  const source = new Store(join(dir, 'source.db'));
  try {
    const project = source.createProject('Historical');
    // A real v84 snapshot predates the claim receipt table.
    source.db.exec('DROP TABLE remote_claim_receipts; PRAGMA user_version=84');
    const restoredPath = await recoverDatabase(join(dir, 'source.db'), join(dir, 'valid'));
    const restored = new Store(restoredPath);
    try {
      assert.equal(restored.getProject(project.id)?.name, 'Historical');
      assert.equal(Number(restored.db.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION);
    } finally { restored.close(); }
    // Permissions were introduced in v66, so their absence at v84 must be rejected.
    source.db.exec('DROP TABLE project_permissions');
    await assert.rejects(recoverDatabase(join(dir, 'source.db'), join(dir, 'invalid')), /UNSUPPORTED_ECHA_DATABASE/u);
    assert.ok(!(await readdir(dir)).includes('invalid'));
  } finally { source.close(); }
});

test('backup validation respects historical schema introduction boundaries', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echa-recovery-version-boundary-'));
  const source = new Store(join(dir, 'source.db'));
  try {
    source.db.exec('DROP TABLE project_permissions; PRAGMA user_version=65');
    const result = await recoverDatabase(join(dir, 'source.db'), join(dir, 'valid'));
    assert.ok(result.endsWith('echa.db'));
    source.db.exec('PRAGMA user_version=66');
    await assert.rejects(recoverDatabase(join(dir, 'source.db'), join(dir, 'invalid')), /UNSUPPORTED_ECHA_DATABASE/u);
  } finally { source.close(); }
});

test('SQLite recovery preserves committed WAL data and restores into a fresh independent database', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echa-recovery-test-'));
  const source = new Store(join(dir, 'active.db'));
  try {
    const project = source.createProject('WAL project');
    const task = source.createTask(project.id, 'Keep this queued task');
    const snapshot = await recoverDatabase(join(dir, 'active.db'), join(dir, 'backup'));
    assert.deepEqual(await readdir(join(dir, 'backup')), ['echa.db']);
    await assert.rejects(recoverDatabase(join(dir, 'active.db'), join(dir, 'backup')), { code: 'EEXIST' });
    source.createProject('Only in the active database');
    const restored = new Store(await recoverDatabase(snapshot, join(dir, 'restore')));
    try {
      assert.deepEqual({ ...restored.getProject(project.id) }, { ...source.getProject(project.id) });
      assert.deepEqual({ ...restored.getTask(project.id, task.id) }, { ...source.getTask(project.id, task.id) });
      assert.equal(restored.listProjects().length, 1);
    } finally { restored.close(); }
    assert.equal(source.listProjects().length, 2);
  } finally { source.close(); }
});

test('recovery rejects malformed data and removes its unpublished destination', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echa-recovery-invalid-'));
  const source = join(dir, 'invalid.db');
  await writeFile(source, 'This is not a database.');
  await assert.rejects(recoverDatabase(source, join(dir, 'restore')));
  assert.deepEqual(await readdir(dir), ['invalid.db']);
});

test('recovery rejects structurally valid SQLite files with missing ECHA schema', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echa-recovery-schema-'));
  const fake = join(dir, 'fake.db');
  const db = new DatabaseSync(fake);
  try {
    db.exec(`CREATE TABLE projects(id TEXT); CREATE TABLE tasks(id TEXT); CREATE TABLE messages(id TEXT);
      PRAGMA user_version=${DATABASE_SCHEMA_VERSION}`);
  } finally { db.close(); }
  await assert.rejects(recoverDatabase(fake, join(dir, 'fake-restore')), /UNSUPPORTED_ECHA_DATABASE/u);
  assert.deepEqual(await readdir(dir), ['fake.db']);

  const source = join(dir, 'valid.db');
  const store = new Store(source);
  try { store.db.exec('DROP TABLE project_permissions'); }
  finally { store.close(); }
  await assert.rejects(recoverDatabase(source, join(dir, 'invalid-restore')), /UNSUPPORTED_ECHA_DATABASE/u);
  // SQLite may retain the source WAL and shared-memory files after a read-only
  // connection. Recovery must remove its own staging and destination directories.
  assert.deepEqual((await readdir(dir)).filter(name => !['valid.db-wal', 'valid.db-shm'].includes(name)).sort(), ['fake.db', 'valid.db']);
});

test('recovery rejects injected schema programs before publishing a snapshot', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echa-recovery-schema-programs-'));
  const path = join(dir, 'source.db');
  const source = new Store(path);
  try {
    source.createProject('Original');
    source.db.exec(`CREATE TRIGGER unexpected_project_update AFTER UPDATE ON projects BEGIN
      UPDATE projects SET name='Changed' WHERE id=NEW.id; END`);
    await assert.rejects(recoverDatabase(path, join(dir, 'trigger-restore')), /UNSUPPORTED_ECHA_DATABASE/u);
    source.db.exec('DROP TRIGGER unexpected_project_update; CREATE VIEW unexpected_projects AS SELECT * FROM projects');
    await assert.rejects(recoverDatabase(path, join(dir, 'view-restore')), /UNSUPPORTED_ECHA_DATABASE/u);
    assert.ok(!(await readdir(dir)).some(name => name.endsWith('-restore')));
    source.db.exec('DROP VIEW unexpected_projects');
    assert.ok((await recoverDatabase(path, join(dir, 'clean-restore'))).endsWith('echa.db'));
  } finally { source.close(); }
});

test('restored startup blocks interrupted runs and quarantines effects without replay', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echa-interrupted-restore-'));
  const sourcePath = join(dir, 'source.db');
  const source = new Store(sourcePath);
  try {
    const project = source.createProject('Interrupted project');
    const task = source.createTask(project.id, 'Interrupted effect');
    source.transitionTask(project.id, task.id, task.revision, 'running');
    const effect = source.claimToolEffect(project.id, task.id, 'example.action', 'input-hash', 'effect-key');
    assert.ok(source.claimToolEffectOutboxDispatch(effect.id, 'interrupted-worker'));
    const queued = source.createTask(project.id, 'Pending work');
    const restored = new Store(await recoverDatabase(sourcePath, join(dir, 'restored')));
    try {
      assert.deepEqual(restored.reconcileInterruptedExecution(), { uncertainEffects: 1, blockedTasks: 1 });
      assert.equal(restored.getTask(project.id, task.id)?.state, 'blocked');
      assert.equal(restored.getTask(project.id, queued.id)?.state, 'queued');
      const quarantined = restored.claimToolEffect(project.id, task.id, 'example.action', 'input-hash', 'effect-key');
      assert.equal(quarantined.id, effect.id);
      assert.equal(quarantined.state, 'uncertain');
      assert.deepEqual(restored.reconcileInterruptedExecution(), { uncertainEffects: 0, blockedTasks: 0 });
      assert.equal(restored.events(project.id).filter(event => event.type === 'tool.uncertain').length, 1);
      const otherProject = restored.createProject('Other project');
      const token = fixtureRandomBytes(32).toString('hex');
      const app = createApi(restored, token);
      const headers = { authorization: `Bearer ${token}` };
      const endpoint = (projectId: string) => `/v1/projects/${projectId}/tasks/${task.id}/unresolved-effects`;
      try {
        assert.equal((await app.request(endpoint(project.id))).status, 401);
        assert.equal((await app.request(endpoint(otherProject.id), { headers })).status, 404);
        const response = await app.request(endpoint(project.id), { headers });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.deepEqual(await response.json(), {
          effects: [{ id: effect.id, toolId: effect.toolId, state: 'uncertain', deliveryState: 'uncertain', deliveryAttempts: 1,
            createdAt: effect.createdAt, updatedAt: quarantined.updatedAt, disposition: null }],
          truncated: false
        });
        const review = (projectId: string, disposition: string) => app.request(`${endpoint(projectId)}/${effect.id}/review`, {
          method: 'PUT', headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ disposition })
        });
        assert.equal((await review(otherProject.id, 'observed')).status, 404);
        assert.equal((await review(project.id, 'succeeded')).status, 400);
        assert.equal((await review(project.id, 'observed')).status, 200);
        assert.equal((await review(project.id, 'observed')).status, 200);
      const journal = restored.events(project.id);
      const reviews = journal.filter(event => event.type === 'tool.reviewed');
      assert.equal(reviews.length, 1);
      assert.equal(reviews[0]?.version, 1);
      assert.equal(reviews[0]?.correlationId, task.id);
      assert.equal(journal.find(event => event.type === 'tool.uncertain')?.correlationId, task.id);
      assert.equal(journal.find(event => event.type === 'task.transitioned')?.correlationId, task.id);
      assert.deepEqual(restored.events(project.id, reviews[0]!.sequence - 1), reviews);
        assert.equal(restored.listUnresolvedTaskEffects(project.id, task.id).effects[0]?.disposition, 'observed');
        assert.equal(restored.getToolEffect(task.id, 'effect-key')?.state, 'uncertain');
        assert.equal(restored.getTask(project.id, task.id)?.state, 'blocked');
      } finally { app.dispose(); }
    } finally { restored.close(); }
    assert.equal(source.getTask(project.id, task.id)?.state, 'running');
    assert.equal(source.getToolEffect(task.id, 'effect-key')?.state, 'pending');
  } finally { source.close(); }
});
