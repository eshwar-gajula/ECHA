import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { retrieveResearchCandidates } from '../src/research-retrieval.js';
import { synchronizeProjectKnowledge } from '../src/knowledge-index.js';
import { Store } from '../src/storage.js';
import type { KnowledgeSearchResult } from '../src/storage.js';

function candidate(id: string, hash: string): KnowledgeSearchResult {
  return { sourceId: id, path: id + '.md', sha256: hash.repeat(64), excerpt: 'fixture', bytes: 7,
    modifiedAt: '2026-01-01T00:00:00.000Z', indexedAt: '2026-01-01T00:00:00.000Z', startLine: 1, endLine: 1 };
}

test('multi-facet research reserves a slot for independently relevant evidence', () => {
  const hit = (id: string, excerpt: string): KnowledgeSearchResult => ({ ...candidate(id, id), excerpt });
  const latency = [hit('a', 'Latency measurements for regional systems.'), hit('b', 'Latency measurements for edge systems.'),
    hit('c', 'Latency measurements for mobile systems.')];
  const reliability = hit('d', 'Reliability is measured using successful requests.');
  const search = (query: string) => query === 'reliability' ? [reliability] : [...latency, reliability];
  const results = retrieveResearchCandidates('Compare latency and reliability', search, undefined, 2);
  assert.deepEqual(results.map(item => item.sourceId), ['a', 'd']);
  assert.deepEqual(retrieveResearchCandidates('latency', () => latency, undefined, 2), latency.slice(0, 2));
});

test('diversification uses literal tokens and preserves fused order when coverage ties', () => {
  const a = { ...candidate('a', 'a'), excerpt: 'Latency measurements.' };
  const b = { ...candidate('b', 'b'), excerpt: 'Latencies measured.' };
  const c = { ...candidate('c', 'c'), excerpt: 'Reliability measurements.' };
  const d = { ...candidate('d', 'd'), excerpt: 'Reliability measurements again.' };
  const results = retrieveResearchCandidates('latency reliability', () => [a, b, c, d], undefined, 4);
  assert.deepEqual(results, [a, c, b, d]);
});

test('distinct SQLite search retains both facets when one topic dominates the index', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-research-diversity-'));
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Facet coverage');
    for (let i = 0; i < 12; i++) writeFileSync(join(directory, `latency-${i}.md`), `Latency measurement ${i} records network delay.`);
    writeFileSync(join(directory, 'reliability.md'), 'Reliability measures successful requests over time.');
    await synchronizeProjectKnowledge(store, project.id, directory, { allowedRoot: directory });
    const selected = retrieveResearchCandidates('Compare latency and reliability', (query, limit) =>
      store.searchDistinctKnowledgeDocuments(project.id, query, limit), undefined, 2);
    assert.equal(selected.length, 2);
    assert.ok(selected.some(hit => /latency/iu.test(hit.excerpt)));
    assert.ok(selected.some(hit => /reliability/iu.test(hit.excerpt)));
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});
