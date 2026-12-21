import assert from 'node:assert/strict';
import test from 'node:test';
import { SemanticMemoryIndex } from '../src/semantic-memory.js';
import { Store } from '../src/storage.js';

const identity = { model: 'fixture:latest', digest: 'a'.repeat(64) };

test('status rejects malformed, nonfinite, zero and oversized vectors', async () => {
  const store = new Store(':memory:'), project = store.createProject('Status');
  const item = store.createMemory(project.id, 'Visible memory', 'manual');
  const index = new SemanticMemoryIndex(store, {
    async resolveIdentity() { return identity; },
    async embed(texts) { return { identity, dimensions: 2, vectors: texts.map(() => [1, 0]) }; }
  });
  try {
    await index.build(project.id);
    assert.equal((await index.status(project.id)).state, 'ready');
    for (const bytes of [Buffer.alloc(8), Buffer.alloc(4), (() => {
      const value = Buffer.alloc(8); value.writeFloatLE(NaN); return value;
    })(), (() => { const value = Buffer.alloc(8); value.writeFloatLE(2e6); return value; })()]) {
      store.db.prepare('UPDATE memory_semantic_vectors SET vector=? WHERE memory_id=?').run(bytes, item.id);
      assert.equal((await index.status(project.id)).state, 'stale');
    }
    // Simulate a database imported from a version without the dimension check.
    store.db.exec('PRAGMA ignore_check_constraints=ON');
    store.db.prepare('UPDATE memory_semantic_vectors SET dimensions=0,vector=? WHERE memory_id=?').run(Buffer.alloc(0), item.id);
    store.db.exec('PRAGMA ignore_check_constraints=OFF');
    assert.equal((await index.status(project.id)).state, 'stale');
  } finally { store.close(); }
});

test('status revalidates memories after asynchronous identity discovery', async () => {
  const store = new Store(':memory:'), project = store.createProject('Status race');
  const item = store.createMemory(project.id, 'Original memory', 'manual');
  let change = false;
  const index = new SemanticMemoryIndex(store, {
    async resolveIdentity() {
      if (change) store.correctMemory(project.id, item.id, item.revision, 'Corrected memory');
      return identity;
    },
    async embed(texts) { return { identity, dimensions: 2, vectors: texts.map(() => [1, 0]) }; }
  });
  try {
    await index.build(project.id);
    change = true;
    const status = await index.status(project.id);
    assert.notEqual(status.state, 'ready');
    assert.equal(status.memories, 1);
  } finally { store.close(); }
});
