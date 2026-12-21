import assert from 'node:assert/strict';
import test from 'node:test';
import { Store } from '../src/storage.js';
import { evaluateSemanticMemoryHoldout, semanticMemoryHoldout } from '../scripts/fixtures/semantic-memory-holdout.js';

const identity = { model: 'fixture:latest', digest: 'a'.repeat(64) };
const client = {
  async resolveIdentity() { return identity; },
  async embed(texts: readonly string[]) {
    return { identity, dimensions: 2, vectors: texts.map(text => /backup|snapshot|protection/iu.test(text) ? [1, 0] : [0, 1]) };
  }
};

test('semantic holdout measures actual SQLite indexes without exposing corpus text or mixing projects', async () => {
  const store = new Store(':memory:');
  try {
    const report = await evaluateSemanticMemoryHoldout(store, client, new AbortController().signal, 'test-adapter');
    assert.equal(report.evidence, 'test-adapter');
    assert.equal(report.digest, identity.digest);
    assert.equal(report.dimensions, 2);
    assert.equal(report.projects, 2);
    assert.equal(report.queries, semanticMemoryHoldout.queries.length);
    assert.match(report.datasetSha256, /^[a-f0-9]{64}$/u);
    assert.ok(report.semantic.recall! >= 0 && report.semantic.recall! <= 1);
    for (const item of report.cases) {
      const prefix = item.project === 'atlas' ? 'a' : 'b';
      assert.ok([...item.lexicalRanks, ...item.semanticRanks].every(label => label.startsWith(prefix)));
    }
    assert.doesNotMatch(JSON.stringify(report), /data protection job|original payment method/u);
  } finally { store.close(); }
});

test('holdout rejects cross-project retrieval, invalid depth and cancellation', async () => {
  const store = new Store(':memory:');
  try {
    await assert.rejects(evaluateSemanticMemoryHoldout(store, client, new AbortController().signal, 'test-adapter', 13), /INVALID_HOLDOUT_K/u);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(evaluateSemanticMemoryHoldout(store, client, controller.signal, 'test-adapter'), /abort/i);
    const retrieve = store.retrieveMemories.bind(store);
    store.retrieveMemories = (project, query, k) => retrieve(project, query, k)?.map(item => ({ ...item, projectId: 'foreign' }));
    await assert.rejects(evaluateSemanticMemoryHoldout(store, client, new AbortController().signal, 'test-adapter'), /HOLDOUT_PROJECT_LEAK/u);
  } finally { store.close(); }
});

test('holdout rejects a changed embedding identity', async () => {
  const store = new Store(':memory:');
  let checks = 0;
  const changing = { ...client, async resolveIdentity() { return ++checks === 1 ? identity : { ...identity, digest: 'b'.repeat(64) }; } };
  try {
    await assert.rejects(evaluateSemanticMemoryHoldout(store, changing, new AbortController().signal, 'test-adapter'), /OLLAMA_MODEL_CHANGED/u);
  } finally { store.close(); }
});
