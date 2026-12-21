import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { memoryFtsExpression, rankMemoryCandidates } from '../src/memory-retrieval.js';
import { Store } from '../src/storage.js';

test('FTS retrieves older project memories beyond the recent page and never returns foreign or unrelated notes', () => {
  const store = new Store(':memory:'), project = store.createProject('A'), other = store.createProject('B');
  try {
    const old = store.createMemory(project.id, 'The observatory uses a zephyr spectrometer.', 'manual');
    store.db.prepare('UPDATE memories SET updated_at=? WHERE id=?').run('2020-01-01T00:00:00.000Z', old.id);
    for (let i = 0; i < 110; i++) store.createMemory(project.id, `Routine shipping note number ${i}.`, 'manual');
    store.createMemory(other.id, 'The private zephyr spectrometer is calibrated weekly.', 'manual');
    assert.deepEqual(store.retrieveMemories(project.id, 'Which zephyr spectrometer?')?.map(item => item.id), [old.id]);
    assert.deepEqual(store.retrieveMemories(project.id, 'unrelated volcanology'), []);
    assert.deepEqual(store.retrieveMemories(other.id, 'zephyr')?.map(item => item.projectId), [other.id]);
    assert.equal(memoryFtsExpression('the OR " AND *'), '"or"');
    assert.doesNotThrow(() => store.retrieveMemories(project.id, '" OR * NEAR(zephyr) - NOT'));
  } finally { store.close(); }
});

test('correction and deletion update the FTS index transactionally', () => {
  const store = new Store(':memory:'), project = store.createProject('A');
  try {
    const old = store.createMemory(project.id, 'Original sapphire setting', 'manual');
    const corrected = store.correctMemory(project.id, old.id, old.revision, 'Updated emerald setting');
    assert.ok(corrected);
    assert.deepEqual(store.retrieveMemories(project.id, 'sapphire'), []);
    assert.equal(store.retrieveMemories(project.id, 'emerald')?.[0]?.id, old.id);
    assert.equal(store.deleteMemory(project.id, old.id), true);
    assert.deepEqual(store.retrieveMemories(project.id, 'emerald'), []);
    assert.equal(Number(store.db.prepare('SELECT count(*) AS n FROM memory_retrieval_documents').get()?.n), 0);
    assert.equal(Number(store.db.prepare("SELECT count(*) AS n FROM memory_retrieval_fts WHERE memory_retrieval_fts MATCH 'emerald'").get()?.n), 0);
  } finally { store.close(); }
});

test('schema 77 migration backfills existing memory content and survives reopen', () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-memory-fts-')), path = join(root, 'store.db');
  let store = new Store(path);
  const project = store.createProject('A'), memory = store.createMemory(project.id, 'Migrated zircon index', 'manual');
  store.close();
  const legacy = new DatabaseSync(path);
  legacy.exec(`DROP TRIGGER memory_retrieval_insert; DROP TRIGGER memory_retrieval_update;
    DROP TRIGGER memory_retrieval_document_insert; DROP TRIGGER memory_retrieval_document_delete;
    DROP TRIGGER memory_retrieval_document_update; DROP TABLE memory_retrieval_fts;
    DROP TABLE memory_retrieval_documents; PRAGMA user_version=77;`);
  legacy.close();
  try {
    store = new Store(path);
    assert.equal(store.retrieveMemories(project.id, 'zircon')?.[0]?.id, memory.id);
    store.close(); store = new Store(path);
    assert.equal(store.retrieveMemories(project.id, 'zircon')?.[0]?.id, memory.id);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('bounded ranking retains relevance while considering preference, confidence and recency', () => {
  const store = new Store(':memory:'), project = store.createProject('A');
  try {
    const item = store.createMemory(project.id, 'Example memory', 'manual');
    const old = { ...item, id: 'old', confidence: 0.5, updatedAt: '2020-01-01T00:00:00.000Z' };
    const fresh = { ...item, id: 'fresh', confidence: 1, memoryType: 'preference' as const };
    assert.deepEqual(rankMemoryCandidates([old, fresh], 2).map(row => row.id), ['old', 'fresh']);
    assert.equal(rankMemoryCandidates([fresh, old], 1)[0]?.id, 'fresh');
  } finally { store.close(); }
});
