import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { synchronizeProjectKnowledge } from '../src/knowledge-index.js';
import { searchHybridKnowledge } from '../src/knowledge-hybrid-search.js';
import { Store } from '../src/storage.js';

test('hybrid search combines distinct verified sources and fences changes during embedding', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echa-hybrid-'));
  const workspace = join(dir, 'workspace'); await mkdir(workspace);
  await writeFile(join(workspace, 'keyword.md'), 'Battery maintenance guide.');
  await writeFile(join(workspace, 'meaning.md'), 'Energy storage reference.');
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Hybrid');
    await synchronizeProjectKnowledge(store, project.id, workspace);
    const meaning = store.searchKnowledgeDocuments(project.id, 'Energy')!;
    const results = await searchHybridKnowledge(store, project.id, 'Battery', async () => meaning, async () => dir);
    assert.deepEqual(new Set(results.results.map(item => item.path)), new Set(['keyword.md', 'meaning.md']));
    assert.equal(results.staleCount, 0);
    await writeFile(join(workspace, 'meaning.md'), 'Changed on disk.');
    const stale = await searchHybridKnowledge(store, project.id, 'Battery', async () => meaning, async () => dir);
    assert.deepEqual(stale.results.map(item => item.path), ['keyword.md']);
    assert.equal(stale.staleCount, 1); assert.equal(stale.needsSync, true);
    await assert.rejects(searchHybridKnowledge(store, project.id, 'Battery', async () => {
      await synchronizeProjectKnowledge(store, project.id, workspace); return meaning;
    }, async () => dir), /KNOWLEDGE_SEARCH_CONFLICT/u);
    await assert.rejects(searchHybridKnowledge(store, project.id, '', async () => [], async () => dir), /INVALID_KNOWLEDGE_QUERY/u);
    let boundaryCalls = 0;
    await assert.rejects(searchHybridKnowledge(store, project.id, 'Battery', async () => [],
      async () => ++boundaryCalls === 1 ? dir : workspace), /KNOWLEDGE_SEARCH_CONFLICT/u);
  } finally { store.close(); await rm(dir, { recursive: true, force: true }); }
});
