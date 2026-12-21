import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { KnowledgeSemanticIndex, fuseKnowledgeResults } from '../src/knowledge-semantic.js';
import { Store, type KnowledgeDocumentInput } from '../src/storage.js';

test('semantic project retrieval excludes weak cosine matches before fusion and keeps exact lexical evidence', async () => {
  const store = new Store(':memory:');
  const identity = { model: 'controlled:latest', digest: 'a'.repeat(64) };
  const vectors: Record<string, number[]> = {
    'query': [1, 0], 'exact vehicle': [1, 0], 'related vehicle': [0.8, 0.6],
    'weak vehicle': [0.1, 1], 'orthogonal vehicle': [0, 1], 'opposing vehicle': [-1, 0],
    'private vehicle': [1, 0]
  };
  const client = {
    async resolveIdentity() { return identity; },
    async embed(texts: readonly string[]) {
      return { identity, dimensions: 2, vectors: texts.map(text => {
        const vector = vectors[text] ?? (text === 'Local semantic index readiness check.' ? [1, 0] : undefined);
        assert.ok(vector, text); return vector;
      }) };
    }
  };
  const document = (content: string): KnowledgeDocumentInput => ({ path: content + '.md', content,
    sha256: createHash('sha256').update(content).digest('hex'), bytes: Buffer.byteLength(content), modifiedAt: '2025-01-01T00:00:00.000Z' });
  try {
    const project = store.createProject('Public'), other = store.createProject('Private');
    store.syncKnowledgeDocuments(project.id, resolve(tmpdir(), 'echa-semantic-relevance'), ['exact vehicle', 'related vehicle', 'weak vehicle',
      'orthogonal vehicle', 'opposing vehicle'].map(document), null);
    store.syncKnowledgeDocuments(other.id, resolve(tmpdir(), 'echa-semantic-relevance-other'), [document('private vehicle')], null);
    const index = new KnowledgeSemanticIndex(store, client);
    await index.build(project.id); await index.build(other.id);
    const semantic = await index.search(project.id, 'query');
    assert.deepEqual(semantic.map(item => item.path), ['exact vehicle.md', 'related vehicle.md']);
    const lexical = store.searchDistinctKnowledgeDocuments(project.id, 'weak', 4)!;
    const fused = fuseKnowledgeResults(lexical, semantic);
    assert.ok(fused.some(item => item.path === 'weak vehicle.md'), 'Lexical evidence remains available');
    assert.ok(fused.every(item => !item.path.includes('private')));
  } finally { store.close(); }
});
