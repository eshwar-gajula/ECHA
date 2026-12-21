import assert from 'node:assert/strict';
import test from 'node:test';
import { Store } from '../src/storage.js';
import { projectMemoryHoldout } from '../scripts/fixtures/project-memory-holdout-v1.js';
import { evaluateProjectMemoryHoldout } from '../scripts/fixtures/project-memory-holdout-runner.js';

test('synthetic holdout has independent valid judgments and measures actual SQLite retrieval', () => {
  const store = new Store(':memory:');
  try {
    const report = evaluateProjectMemoryHoldout(store);
    assert.equal(report.evidence, 'synthetic-sqlite-lexical');
    assert.equal(report.projects, 2);
    assert.equal(report.queries, projectMemoryHoldout.queries.length);
    assert.equal(report.memories, 14);
    assert.match(report.datasetSha256, /^[a-f0-9]{64}$/u);
    assert.ok(report.average.recall! >= 0.8, 'Most judged memories should be retrieved in the first four results.');
    assert.ok(report.average.reciprocalRank! >= 0.7, 'Relevant memories should usually rank near the top.');
    for (const item of report.cases) {
      assert.ok(item.ranked.every(label => label.startsWith(item.project === 'atlas' ? 'a' : 'b')));
      assert.ok(item.ndcg >= 0 && item.ndcg <= 1);
    }
    assert.doesNotMatch(JSON.stringify(report), /original payment method|database backups run/u);
  } finally { store.close(); }
});

test('holdout detects a cross-project result even when the retriever returns a plausible match', () => {
  const store = new Store(':memory:');
  const retrieve = store.retrieveMemories.bind(store);
  store.retrieveMemories = (project, query, k) => {
    const rows = retrieve(project, query, k);
    return rows?.map(row => ({ ...row, projectId: 'wrong-project' }));
  };
  try { assert.throws(() => evaluateProjectMemoryHoldout(store), /HOLDOUT_PROJECT_LEAK/u); }
  finally { store.close(); }
});

test('holdout rejects unsupported result depths before creating projects', () => {
  const store = new Store(':memory:');
  try {
    assert.throws(() => evaluateProjectMemoryHoldout(store, 0), /INVALID_HOLDOUT_K/u);
    assert.throws(() => evaluateProjectMemoryHoldout(store, 13), /INVALID_HOLDOUT_K/u);
  } finally { store.close(); }
});
