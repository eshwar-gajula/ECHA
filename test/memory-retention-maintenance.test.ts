import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store } from '../src/storage.js';

test('idle expired memories are physically purged on startup with scoped event scrubbing', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-memory-retention-'));
  const path = join(directory, 'memory.db');
  let store: Store | undefined = new Store(path);
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    const expired = store.createMemory(a.id, 'Expired content', 'expired source');
    const retained = store.createMemory(b.id, 'Retained content', 'retained source');
    store.db.prepare('UPDATE memories SET expires_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z', expired.id);
    store.close(); store = undefined;
    store = new Store(path);
    assert.equal(store.db.prepare('SELECT id FROM memories WHERE id=?').get(expired.id), undefined);
    assert.equal(store.db.prepare('SELECT id FROM memories WHERE id=?').get(retained.id)?.id, retained.id);
    const events = store.db.prepare('SELECT scope_id,type,payload FROM events WHERE scope_id IN (?,?)').all(a.id, b.id);
    assert.ok(!JSON.stringify(events).includes('expired source'));
    assert.ok(JSON.stringify(events).includes('retained source'));
    assert.equal(events.filter(event => event.scope_id === a.id && event.type === 'memory.expired').length, 1);
    assert.equal(store.cleanupExpiredMemoryRetention(), 0, 'repeated maintenance is idempotent');
  } finally { store?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('memory retention maintenance bounds each pass and keeps unexpired notes', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Batch');
    const retained = store.createMemory(project.id, 'Keep note', 'user-note');
    const insert = store.db.prepare(`INSERT INTO memories(id,project_id,content,source,created_at,updated_at,expires_at)
      VALUES(?,?,?, ?,?,?,?)`);
    for (let i = 0; i < 105; i++) insert.run(`expired-${i}`, project.id, 'old', 'source', '2000-01-01T00:00:00.000Z',
      '2000-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z');
    assert.equal(store.cleanupExpiredMemoryRetention(), 100);
    assert.equal(store.cleanupExpiredMemoryRetention(), 5);
    assert.equal(store.cleanupExpiredMemoryRetention(), 0);
    assert.equal(store.db.prepare('SELECT id FROM memories WHERE id=?').get(retained.id)?.id, retained.id);
  } finally { store.close(); }
});
