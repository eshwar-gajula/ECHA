import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { synchronizeProjectKnowledge } from '../src/knowledge-index.js';
import { verifiedKnowledgeSearch } from '../src/knowledge-search-verification.js';
import { Store } from '../src/storage.js';

test('verified search derives excerpts and metadata from the scoped live source', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-verified-excerpt-'));
  const store = new Store(':memory:');
  try {
    const project = store.createProject('One'), other = store.createProject('Other');
    await writeFile(join(root, 'guide.md'), 'Intro\r\nLatency measured here.\rConclusion');
    await synchronizeProjectKnowledge(store, project.id, root);
    await synchronizeProjectKnowledge(store, other.id, root);
    const [candidate] = store.searchKnowledgeDocuments(project.id, 'latency')!;
    const [foreign] = store.searchKnowledgeDocuments(other.id, 'latency')!;
    assert.ok(candidate && foreign);
    const forged = { ...candidate, excerpt: 'Invented statement about latency.', bytes: 9999, modifiedAt: 'wrong' };
    const result = await verifiedKnowledgeSearch(store, project.id, () => [forged, foreign], async () => root);
    assert.equal(result.staleCount, 1);
    assert.equal(result.needsSync, true);
    assert.equal(result.results.length, 1);
    assert.equal(result.results[0]?.excerpt, 'Intro\nLatency measured here.\nConclusion');
    assert.equal(result.results[0]?.bytes, candidate.bytes);
    assert.equal(result.results[0]?.modifiedAt, candidate.modifiedAt);
    assert.equal(forged.modifiedAt, 'wrong', 'verification does not mutate the caller candidate');
    for (const range of [{ startLine: 0 }, { endLine: 4 }, { startLine: 3, endLine: 2 }, { startLine: NaN }]) {
      const invalid = await verifiedKnowledgeSearch(store, project.id, () => [{ ...candidate, ...range }], async () => root);
      assert.deepEqual(invalid.results, []);
      assert.equal(invalid.staleCount, 1);
    }
  } finally { store.close(); await rm(root, { recursive: true, force: true }); }
});
