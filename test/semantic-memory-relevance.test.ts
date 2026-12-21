import assert from 'node:assert/strict';
import test from 'node:test';
import { SemanticMemoryIndex } from '../src/semantic-memory.js';
import { Store } from '../src/storage.js';

function fixture() {
  const store = new Store(':memory:');
  const project = store.createProject('One');
  const client = {
    async resolveIdentity() { return { model: 'fixture:latest', digest: 'a'.repeat(64) }; },
    async embed() { throw new Error('Unused fixture'); }
  };
  return { store, project, client };
}

test('semantic retrieval excludes weak, orthogonal and opposing memories before limiting results', async () => {
  const f = fixture();
  const vectors: Record<string, number[]> = {
    query: [1, 0], exact: [1, 0], related: [0.8, 0.6], weak: [0.1, 1],
    orthogonal: [0, 1], opposing: [-1, 0], unrelated: [0, -1],
  };
  const index = new SemanticMemoryIndex(f.store, { ...f.client, async embed(texts) {
    return { identity: { model: 'fixture:latest', digest: 'a'.repeat(64) }, dimensions: 2,
      vectors: texts.map(text => { const vector = vectors[text]; assert.ok(vector); return vector; }) };
  } });
  try {
    const exact = f.store.createMemory(f.project.id, 'exact', 'manual');
    const related = f.store.createMemory(f.project.id, 'related', 'manual');
    for (const content of ['weak', 'orthogonal', 'opposing']) f.store.createMemory(f.project.id, content, 'manual');
    await index.build(f.project.id);
    assert.deepEqual((await index.search(f.project.id, 'query')).map(item => item.id), [exact.id, related.id]);
    assert.deepEqual((await index.search(f.project.id, 'query', 1)).map(item => item.id), [exact.id]);
    assert.deepEqual(await index.search(f.project.id, 'unrelated'), []);
  } finally { f.store.close(); }
});
