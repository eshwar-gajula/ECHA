import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryRetrievalDataset as dataset } from '../scripts/fixtures/memory-retrieval-v1.js';
import { retrievalMetrics } from '../scripts/fixtures/retrieval-metrics.js';

test('binary retrieval metrics account for rank, missing results and duplicates', () => {
  assert.deepEqual(retrievalMetrics(['a', 'b'], ['a', 'b'], 2), { recall: 1, reciprocalRank: 1, ndcg: 1 });
  assert.equal(retrievalMetrics(['x', 'a', 'a'], ['a', 'b'], 3).recall, 0.5);
  assert.equal(retrievalMetrics(['x', 'a'], ['a'], 2).reciprocalRank, 0.5);
  assert.equal(retrievalMetrics([], ['a'], 4).ndcg, 0);
  assert.throws(() => retrievalMetrics([], [], 1));
  assert.throws(() => retrievalMetrics([], ['a'], 0));
});

test('versioned dataset has unique IDs and valid relevance labels', () => {
  const ids = new Set(dataset.memories.map(([id]) => id));
  assert.equal(ids.size, dataset.memories.length);
  assert.equal(new Set(dataset.queries.map(([id]) => id)).size, dataset.queries.length);
  for (const [, query, relevant] of dataset.queries) {
    assert.ok(query.trim()); assert.ok(relevant.length);
    assert.ok(relevant.every(id => ids.has(id)));
  }
});
