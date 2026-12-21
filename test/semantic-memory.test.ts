import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SemanticMemoryIndex } from '../src/semantic-memory.js';
import { Store } from '../src/storage.js';

function fixture() {
  const store = new Store(':memory:');
  const project = store.createProject('One'), other = store.createProject('Two');
  let digest = 'a'.repeat(64), beforeEmbed: (() => void) | undefined;
  const seen: string[][] = [];
  const client = {
    async resolveIdentity() { return { model: 'fixture:latest', digest }; },
    async embed(texts: readonly string[]) {
      seen.push([...texts]); beforeEmbed?.();
      return { identity: { model: 'fixture:latest', digest }, dimensions: 2,
        vectors: texts.map(text => /car|vehicle|automobile/iu.test(text) ? [1, 0] : [0, 1]) };
    }
  };
  return { store, project, other, client, seen, index: new SemanticMemoryIndex(store, client),
    changeDigest() { digest = 'b'.repeat(64); }, onEmbed(fn: () => void) { beforeEmbed = fn; } };
}

test('semantic memory ranks project-scoped active memories and removes vectors on deletion', async () => {
  const f = fixture();
  try {
    const car = f.store.createMemory(f.project.id, 'An automobile is parked.', 'manual');
    f.store.createMemory(f.project.id, 'Bread is baking.', 'manual');
    f.store.createMemory(f.other.id, 'Private vehicle.', 'manual');
    assert.equal((await f.index.status(f.project.id)).state, 'missing');
    assert.equal((await f.index.build(f.project.id)).memories, 2);
    assert.ok(!f.seen.flat().includes('Private vehicle.'));
    assert.equal((await f.index.search(f.project.id, 'car'))[0]?.id, car.id);
    await assert.rejects(f.index.search(f.other.id, 'car'), /STALE/u);
    assert.equal(f.store.deleteMemory(f.project.id, car.id), true);
    assert.equal(Number(f.store.db.prepare('SELECT COUNT(*) AS n FROM memory_semantic_vectors WHERE memory_id=?').get(car.id)?.n), 0);
    assert.equal((await f.index.status(f.project.id)).state, 'ready');
  } finally { f.store.close(); }
});

test('correction invalidates vectors and concurrent edits cannot publish stale data', async () => {
  const f = fixture();
  try {
    const item = f.store.createMemory(f.project.id, 'Original car.', 'manual');
    await f.index.build(f.project.id);
    f.store.correctMemory(f.project.id, item.id, item.revision, 'Updated vehicle.');
    await assert.rejects(f.index.search(f.project.id, 'car'), /STALE/u);
    f.onEmbed(() => { f.store.correctMemory(f.project.id, item.id, 2, 'Newer content.'); });
    await assert.rejects(f.index.build(f.project.id), /CONFLICT/u);
    assert.equal((await f.index.status(f.project.id)).state, 'missing');
  } finally { f.store.close(); }
});

test('model retag, cancellation and malformed vectors fail closed', async () => {
  const f = fixture();
  try {
    f.store.createMemory(f.project.id, 'An automobile.', 'manual');
    await f.index.build(f.project.id);
    f.changeDigest();
    assert.equal((await f.index.status(f.project.id)).state, 'stale');
    await assert.rejects(f.index.search(f.project.id, 'car'), /STALE/u);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(f.index.build(f.project.id, controller.signal));
    await assert.rejects(f.index.search(f.project.id, 'car', 8, controller.signal));
    const malformed = new SemanticMemoryIndex(f.store, { ...f.client, async embed() {
      return { identity: { model: 'fixture:latest', digest: 'b'.repeat(64) }, dimensions: 2, vectors: [[NaN, 1]] };
    } });
    await assert.rejects(malformed.build(f.project.id), /INVALID_SEMANTIC_MEMORY_VECTOR/u);
    assert.equal((await f.index.status(f.project.id)).state, 'stale');
    await assert.rejects(f.index.search(f.project.id, 'x'.repeat(4001)), /INVALID_SEMANTIC_MEMORY_QUERY/u);
  } finally { f.store.close(); }
});

test('expired, superseded and private conversation memories are never embedded or returned', async () => {
  const f = fixture();
  try {
    const expired = f.store.createMemory(f.project.id, 'Expired secret', 'manual');
    const superseded = f.store.createMemory(f.project.id, 'Superseded secret', 'manual');
    const hidden = f.store.createMemory(f.project.id, 'Hidden secret', 'manual');
    const visible = f.store.createMemory(f.project.id, 'Visible car', 'manual');
    const conversation = f.store.createConversation(f.project.id, 'Temporary', null, true);
    const message = f.store.addMessage(f.project.id, conversation.id, 'user', 'Private message');
    f.store.db.prepare('UPDATE memories SET expires_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z', expired.id);
    f.store.db.prepare('UPDATE memories SET superseded_by=? WHERE id=?').run(visible.id, superseded.id);
    f.store.db.prepare('UPDATE memories SET source_message_id=? WHERE id=?').run(message.id, hidden.id);
    assert.equal((await f.index.build(f.project.id)).memories, 1);
    assert.deepEqual(f.seen.flat(), ['Visible car']);
    assert.deepEqual((await f.index.search(f.project.id, 'car')).map(item => item.id), [visible.id]);
    f.onEmbed(() => { f.store.deleteMemory(f.project.id, visible.id); });
    await assert.rejects(f.index.search(f.project.id, 'car'), /STALE/u);
  } finally { f.store.close(); }
});

test('schema 59 upgrades without losing memories', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-semantic-migration-'));
  const path = join(directory, 'store.db');
  let store = new Store(path);
  try {
    const project = store.createProject('Migration');
    const memory = store.createMemory(project.id, 'A car.', 'manual');
    store.db.exec(`DROP TRIGGER memory_semantic_invalidate; DROP TRIGGER memory_semantic_conversation_privacy;
      DROP TRIGGER memory_semantic_message_delete; DROP TABLE memory_semantic_vectors;
      DROP INDEX memories_project_id_unique; PRAGMA user_version=59`);
    store.close(); store = new Store(path);
    assert.equal(Number(store.db.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION);
    assert.equal(store.getMemory(project.id, memory.id)?.content, 'A car.');
    assert.equal(store.db.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('conversation privacy changes immediately purge related vectors', async () => {
  const f = fixture();
  try {
    const conversation = f.store.createConversation(f.project.id, 'Source');
    const message = f.store.addMessage(f.project.id, conversation.id, 'user', 'A car.');
    const memory = f.store.createMemory(f.project.id, 'A car.', 'manual');
    f.store.db.prepare('UPDATE memories SET source_message_id=? WHERE id=?').run(message.id, memory.id);
    await f.index.build(f.project.id);
    f.store.db.prepare('UPDATE conversations SET deleted_at=? WHERE id=?').run(new Date().toISOString(), conversation.id);
    assert.equal(Number(f.store.db.prepare('SELECT COUNT(*) AS n FROM memory_semantic_vectors WHERE memory_id=?').get(memory.id)?.n), 0);
    await assert.rejects(f.index.search(f.project.id, 'car'), /STALE/u);
  } finally { f.store.close(); }
});

test('incremental memory builds reuse only unchanged project revisions and re-embed after retag', async () => {
  const f = fixture();
  try {
    const changed = f.store.createMemory(f.project.id, 'An automobile.', 'manual');
    f.store.createMemory(f.project.id, 'Bread is baking.', 'manual');
    f.store.createMemory(f.other.id, 'Private vehicle.', 'manual');
    await f.index.build(f.project.id);
    f.seen.length = 0;
    f.store.correctMemory(f.project.id, changed.id, changed.revision, 'A new vehicle.');
    await f.index.build(f.project.id);
    assert.deepEqual(f.seen.flat(), ['A new vehicle.']);
    assert.equal((await f.index.search(f.project.id, 'car'))[0]?.id, changed.id);
    f.seen.length = 0; f.changeDigest();
    await f.index.build(f.project.id);
    assert.deepEqual(new Set(f.seen.flat()), new Set(['A new vehicle.', 'Bread is baking.']));
  } finally { f.store.close(); }
});

test('a model retag before publishing reused memory vectors leaves the prior index intact', async () => {
  const f = fixture();
  try {
    f.store.createMemory(f.project.id, 'An automobile.', 'manual');
    await f.index.build(f.project.id);
    const old = f.store.db.prepare('SELECT digest FROM memory_semantic_vectors WHERE project_id=?').get(f.project.id)?.digest;
    let calls = 0;
    const retag = new SemanticMemoryIndex(f.store, { ...f.client,
      async resolveIdentity() { return { model: 'fixture:latest', digest: (++calls === 1 ? 'a' : 'b').repeat(64) }; } });
    await assert.rejects(retag.build(f.project.id), /OLLAMA_MODEL_CHANGED/u);
    assert.equal(f.store.db.prepare('SELECT digest FROM memory_semantic_vectors WHERE project_id=?').get(f.project.id)?.digest, old);
  } finally { f.store.close(); }
});
