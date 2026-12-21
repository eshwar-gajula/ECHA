import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { Store } from '../src/storage.js';
import { projectRetrievalDataset } from '../scripts/fixtures/project-retrieval-v1.js';
import { evaluateProjectRetrieval, loadProjectCorpus } from '../scripts/fixtures/project-retrieval-runner.js';

test('reviewed corpus has valid unique paths, labels and source hashes', async () => {
  const documents = await loadProjectCorpus(resolve('.'));
  const paths = new Set(documents.map(item => item.path));
  assert.equal(paths.size, projectRetrievalDataset.files.length);
  assert.equal(new Set(projectRetrievalDataset.queries.map(([id]) => id)).size, projectRetrievalDataset.queries.length);
  for (const [, , relevant] of projectRetrievalDataset.queries) assert.ok(relevant.every(path => paths.has(path)));
  assert.ok(documents.every(item => /^[a-f0-9]{64}$/.test(item.sha256) && item.bytes > 0));
});

test('benchmark labels test adapters and reports degraded semantic searches without leaking text', async () => {
  const documents = await loadProjectCorpus(resolve('.'));
  const store = new Store(':memory:');
  const identity = { model: 'test:latest', digest: 'a'.repeat(64) };
  let indexBuilt = false;
  let identityChecks = 0;
  const client = { async resolveIdentity() { if (++identityChecks >= 2) indexBuilt = true; return identity; }, async embed(texts: readonly string[]) {
    // Warm-up and index batches succeed. Queries begin after the post-build
    // identity check, which also handles a one-item final index batch.
    if (indexBuilt && texts.length === 1) throw new Error('private provider detail');
    return { identity, dimensions: 2, vectors: texts.map(() => [1, 0]) };
  } };
  try {
    const report = await evaluateProjectRetrieval(store, documents, client, AbortSignal.timeout(30_000), 'test-adapter');
    assert.equal(report.evidence, 'test-adapter');
    assert.equal(report.queries, projectRetrievalDataset.queries.length);
    assert.ok(report.failures > 0);
    assert.equal(report.cases.at(-1)?.failure, 'unavailable');
    assert.doesNotMatch(JSON.stringify(report), /private provider detail|reciprocal rank fusion lexical semantic/);
    assert.deepEqual(report.lexical, report.hybrid);
  } finally { store.close(); }
});

test('benchmark honors cancellation before evaluating queries', async () => {
  const store = new Store(':memory:');
  const controller = new AbortController(); controller.abort();
  const client = { async resolveIdentity() { throw new Error('unexpected'); }, async embed() { throw new Error('unexpected'); } };
  try { await assert.rejects(evaluateProjectRetrieval(store, [], client, controller.signal, 'test-adapter'), /abort/i); }
  finally { store.close(); }
});
