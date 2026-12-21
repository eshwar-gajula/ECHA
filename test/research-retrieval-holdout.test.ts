import assert from 'node:assert/strict';
import test from 'node:test';
import { Store } from '../src/storage.js';
import { evaluateResearchRetrievalHoldout } from '../scripts/fixtures/research-retrieval-holdout-runner.js';

test('versioned saved-research holdout measures ranking and project/hash isolation deterministically', () => {
  const reports = [];
  for (let i = 0; i < 2; i++) {
    const store = new Store(':memory:');
    try { reports.push(evaluateResearchRetrievalHoldout(store)); }
    finally { store.close(); }
  }
  assert.deepEqual(reports[0], reports[1]);
  const report = reports[0]!;
  assert.equal(report.evidence, 'synthetic-sqlite-saved-research');
  assert.equal(report.projects, 2); assert.equal(report.sources, 12); assert.equal(report.queries, 10);
  assert.equal(report.negativeChecks, 29);
  assert.ok(report.average.recall! >= 0.9); assert.ok(report.average.ndcg! >= 0.8);
  assert.match(report.datasetSha256, /^[a-f0-9]{64}$/u);
  assert.doesNotMatch(JSON.stringify(report), /Orchard irrigation|https:\/\//u);
});

test('holdout rejects invalid ranking cutoffs', () => {
  const store = new Store(':memory:');
  try { for (const k of [0, 13, 1.5, NaN]) assert.throws(() => evaluateResearchRetrievalHoldout(store, k), /INVALID_HOLDOUT_K/u); }
  finally { store.close(); }
});
