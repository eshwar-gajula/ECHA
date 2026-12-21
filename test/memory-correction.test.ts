import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { MemoryPipeline } from '../src/memory-pipeline.js';
import { Store } from '../src/storage.js';

const token = 'memory-correction-test-token-0000000000000000';
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

test('correction is scoped, revisioned, scrubbed and durable', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-correction-'));
  const path = join(directory, 'test.db');
  let store = new Store(path);
  let app = createApi(store, token);
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    const memory = store.createMemory(a.id, 'Old private content', 'old private source');
    const other = store.createMemory(b.id, 'Other content', 'other');
    const endpoint = `/v1/projects/${a.id}/memories/${memory.id}`;
    const put = (url: string, body: unknown) => app.request(url, { method: 'PUT', headers, body: JSON.stringify(body) });
    assert.equal((await app.request(endpoint, { method: 'PUT', body: '{}' })).status, 401);
    assert.equal((await put(endpoint, { revision: 1, content: 'x', extra: true })).status, 400);
    assert.equal((await put(endpoint, { revision: 1, content: '  ' })).status, 400);
    assert.equal((await put(`/v1/projects/${b.id}/memories/${memory.id}`, { revision: 1, content: 'attack' })).status, 404);
    const response = await put(endpoint, { revision: 1, content: 'Corrected preference' });
    assert.equal(response.status, 200);
    const corrected = await response.json();
    assert.equal(corrected.revision, 2);
    assert.ok(corrected.correctedAt);
    assert.equal(corrected.content, 'Corrected preference');
    assert.equal((await put(endpoint, { revision: 1, content: 'stale edit' })).status, 409);
    const events = store.db.prepare('SELECT payload FROM events WHERE scope_id=?').all(a.id);
    assert.ok(!JSON.stringify(events).includes('old private source'));
    assert.ok(!JSON.stringify(events).includes('Old private content'));
    assert.equal(store.retrieveMemories(a.id, 'Corrected')?.[0]?.content, 'Corrected preference');
    assert.equal(store.listMemories(b.id)?.[0]?.id, other.id);
    app.dispose(); store.close();
    store = new Store(path); app = createApi(store, token);
    assert.equal(store.listMemories(a.id)?.[0]?.revision, 2);
    assert.equal(store.listMemories(a.id)?.[0]?.content, 'Corrected preference');
    assert.equal(store.deleteMemory(a.id, memory.id), true);
    const remaining = store.db.prepare('SELECT type FROM events WHERE scope_id=? AND json_extract(payload,\'$.id\')=?')
      .all(a.id, memory.id) as Array<{ type: string }>;
    assert.deepEqual(remaining.map(row => row.type), ['memory.deleted']);
  } finally { app.dispose(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('manual correction preserves source provenance and resists automatic recapture', async () => {
  const store = new Store(':memory:');
  const pipeline = new MemoryPipeline(store);
  try {
    const project = store.createProject('A');
    const conversation = store.createConversation(project.id, 'Preferences');
    store.setMemorySettings(project.id, { autoCaptureEnabled: true, retentionDays: 365 });
    const message = store.addMessage(project.id, conversation.id, 'user', 'I prefer concise answers.');
    await pipeline.flush();
    const memory = store.listMemories(project.id)![0]!;
    const corrected = store.correctMemory(project.id, memory.id, memory.revision, 'detailed answers');
    assert.equal(corrected?.sourceMessageId, message.id);
    store.addMessage(project.id, conversation.id, 'user', 'I prefer concise answers.');
    await pipeline.flush();
    assert.equal(store.listMemories(project.id)?.length, 1);
    assert.equal(store.listMemories(project.id)?.[0]?.content, 'detailed answers');
    store.deleteConversation(project.id, conversation.id);
    assert.deepEqual(store.listMemories(project.id), []);
  } finally { pipeline.dispose(); store.close(); }
});

test('export reads a WAL snapshot while another connection holds the writer lock', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-export-snapshot-'));
  const path = join(directory, 'test.db');
  const reader = new Store(path);
  const writer = new Store(path);
  try {
    const project = reader.createProject('A');
    writer.db.exec('BEGIN IMMEDIATE');
    try {
      writer.db.prepare('UPDATE projects SET name=? WHERE id=?').run('Uncommitted', project.id);
      assert.equal(reader.exportProject(project.id)?.project.name, 'A');
    } finally { writer.db.exec('ROLLBACK'); }
  } finally { reader.close(); writer.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('schema 56 migration preserves existing memories and initializes correction metadata', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-memory-migration-'));
  const path = join(directory, 'test.db');
  let store: Store | undefined = new Store(path);
  try {
    const project = store.createProject('Migration');
    const memory = store.createMemory(project.id, 'Existing note', 'user-note');
    store.db.exec('DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; ALTER TABLE memories DROP COLUMN corrected_at; ALTER TABLE memories DROP COLUMN revision; PRAGMA user_version=56');
    store.close(); store = undefined;
    store = new Store(path);
    assert.equal(store.listMemories(project.id)?.[0]?.revision, 1);
    assert.equal(store.listMemories(project.id)?.[0]?.correctedAt, null);
    assert.equal(store.correctMemory(project.id, memory.id, 1, 'Updated note')?.revision, 2);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { store?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('single memory reads require authentication and respect project and lifecycle boundaries', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    const memory = store.createMemory(a.id, 'Original', 'user-note');
    const endpoint = (projectId: string, id: string) => `/v1/projects/${projectId}/memories/${id}`;
    assert.equal((await app.request(endpoint(a.id, memory.id))).status, 401);
    assert.equal((await app.request(endpoint(b.id, memory.id), { headers })).status, 404);
    assert.equal((await app.request(endpoint(a.id, 'missing'), { headers })).status, 404);
    assert.equal((await app.request(endpoint('missing', memory.id), { headers })).status, 404);
    const corrected = store.correctMemory(a.id, memory.id, 1, 'Latest')!;
    const response = await app.request(endpoint(a.id, memory.id), { headers });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), corrected);
    store.db.prepare('UPDATE memories SET expires_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z', memory.id);
    assert.equal((await app.request(endpoint(a.id, memory.id), { headers })).status, 404);
    assert.equal((await app.request(`/v1/projects/${a.id}/memories/settings`, { headers })).status, 200);
  } finally { app.dispose(); store.close(); }
});
