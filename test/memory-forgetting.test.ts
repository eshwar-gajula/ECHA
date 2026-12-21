import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { MemoryPipeline } from '../src/memory-pipeline.js';
import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import { Store } from '../src/storage.js';

test('forgetting blocks queued and processing history for that family, but allows later messages', async () => {
  const store = new Store(':memory:');
  const pipeline = new MemoryPipeline(store);
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    const ca = store.createConversation(a.id, 'A'), cb = store.createConversation(b.id, 'B');
    for (const p of [a, b]) store.setMemorySettings(p.id, { autoCaptureEnabled: true, retentionDays: 365 });
    store.addMessage(a.id, ca.id, 'user', 'I prefer concise answers.');
    await pipeline.flush();
    const memory = store.listMemories(a.id)![0]!;
    store.addMessage(a.id, ca.id, 'user', 'I prefer concise answers.');
    const processing = store.claimNextMemoryCaptureJob()!;
    store.addMessage(a.id, ca.id, 'user', 'I prefer concise answers.');
    store.addMessage(b.id, cb.id, 'user', 'I prefer concise answers.');
    assert.equal(store.deleteMemory(b.id, memory.id), false);
    assert.equal(store.deleteMemory(a.id, memory.id), true);
    store.completeMemoryCaptureJob(processing.id, [{ type: 'preference', key: 'response-style', content: 'concise answers', confidence: 0.9 }]);
    await pipeline.flush();
    assert.deepEqual(store.listMemories(a.id), []);
    assert.equal(store.listMemories(b.id)?.length, 1);
    const tombstones = store.db.prepare('SELECT * FROM forgotten_memory_families').all();
    assert.equal(tombstones.length, 1);
    assert.ok(!JSON.stringify(tombstones).includes('response-style'));
    store.addMessage(a.id, ca.id, 'user', 'I prefer detailed answers.');
    await pipeline.flush();
    assert.equal(store.listMemories(a.id)?.[0]?.content, 'detailed answers');
  } finally { pipeline.dispose(); store.close(); }
});

test('schema 91 migration fences preexisting queued jobs and preserves other data', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-forgetting-'));
  const path = join(dir, 'store.db');
  let store = new Store(path);
  let pipeline: MemoryPipeline | undefined;
  try {
    const p = store.createProject('Migration');
    const c = store.createConversation(p.id, 'Preferences');
    store.setMemorySettings(p.id, { autoCaptureEnabled: true, retentionDays: 90 });
    store.addMessage(p.id, c.id, 'user', 'I prefer concise answers.');
    const job = store.claimNextMemoryCaptureJob()!;
    store.completeMemoryCaptureJob(job.id, [{ type: 'preference', key: 'response-style', content: 'concise answers', confidence: 0.9 }]);
    const memory = store.listMemories(p.id)![0]!;
    store.addMessage(p.id, c.id, 'user', 'I prefer concise answers.');
    store.db.exec('DROP TABLE forgotten_memory_families; ALTER TABLE memory_capture_jobs DROP COLUMN source_sequence; PRAGMA user_version=91');
    store.close(); store = new Store(path);
    assert.equal(Number(store.db.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION);
    assert.equal(store.getMemory(p.id, memory.id)?.content, 'concise answers');
    assert.equal(store.deleteMemory(p.id, memory.id), true);
    pipeline = new MemoryPipeline(store);
    await pipeline.flush();
    assert.deepEqual(store.listMemories(p.id), []);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
    store.addMessage(p.id, c.id, 'user', 'I prefer concise answers.');
    await pipeline.flush();
    assert.equal(store.listMemories(p.id)?.length, 1);
  } finally { pipeline?.dispose(); store.close(); rmSync(dir, { recursive: true, force: true }); }
});
