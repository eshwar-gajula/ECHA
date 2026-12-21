import assert from 'node:assert/strict';
import test from 'node:test';
import { Store } from '../src/storage.js';
import { evaluateMemoryAcceptance, memoryAcceptanceCorpus } from '../scripts/fixtures/memory-retrieval-evaluation.js';

const identity = { model: 'fixture:latest', digest: 'a'.repeat(64) };
function adapter() {
  const inputs: string[] = [];
  return { inputs, async resolveIdentity() { return identity; }, async embed(texts: readonly string[]) {
    inputs.push(...texts);
    // Deterministic test vectors only. They exercise ranking and isolation, not model quality.
    const category = (text: string) => /backup|restore/iu.test(text) ? 0 : /refund|payment|invoice|billing/iu.test(text) ? 1 :
      /maya|communication|status|meeting agenda/iu.test(text) ? 2 : /signing|keys/iu.test(text) ? 3 :
      /queue|monitoring|alerts/iu.test(text) ? 4 : /documentation|docs/iu.test(text) ? 5 :
      /conference|display|hdmi/iu.test(text) ? 6 : 7;
    return { identity, dimensions: 8, vectors: texts.map(text => Array.from({ length: 8 }, (_, index) => index === category(text) ? 1 : 0)) };
  } };
}

test('memory acceptance measures precision, ranking, latency and project isolation using real SQLite', async () => {
  const store = new Store(':memory:'), client = adapter();
  try {
    const report = await evaluateMemoryAcceptance(store, client, AbortSignal.timeout(30_000), 'test-adapter');
    assert.equal(report.evidence, 'test-adapter');
    assert.equal(report.digest, identity.digest);
    assert.equal(report.queries, memoryAcceptanceCorpus.queries.length);
    assert.equal(report.failures, 0);
    assert.equal(report.buildFailure, null);
    assert.ok(report.lexical.precisionAtK! > 0 && report.lexical.precisionAtK! <= 1);
    assert.ok(report.hybrid.recall! > 0 && report.hybrid.ndcg! <= 1);
    assert.ok(report.cases.every(item => item.lexicalMs >= 0 && item.semanticMs >= 0));
    assert.equal(report.cases.at(-1)?.hasJudgments, false);
    assert.ok(memoryAcceptanceCorpus.privateMemories.every(([, text]) => !client.inputs.includes(text)));
    assert.doesNotMatch(JSON.stringify(report), /Private project override|original payment method|What communication preferences/u);
  } finally { store.close(); }
});

test('provider errors are reported without private details and lexical fallback remains measurable', async () => {
  const store = new Store(':memory:'), client = adapter();
  let calls = 0;
  const broken = { ...client, async embed(texts: readonly string[]) {
    if (++calls > 1) throw new Error('private provider diagnostic');
    return client.embed(texts);
  } };
  try {
    const report = await evaluateMemoryAcceptance(store, broken, AbortSignal.timeout(30_000), 'test-adapter');
    assert.equal(report.failures, report.queries);
    assert.ok(report.cases.every(item => item.failure === 'unavailable'));
    assert.deepEqual(report.lexical, report.hybrid);
    assert.doesNotMatch(JSON.stringify(report), /private provider diagnostic/u);
  } finally { store.close(); }
});

test('evaluation stops before writing or requesting embeddings when cancelled', async () => {
  const store = new Store(':memory:'), client = adapter(), controller = new AbortController();
  controller.abort();
  try {
    await assert.rejects(evaluateMemoryAcceptance(store, client, controller.signal, 'test-adapter'), /abort/i);
    assert.equal(client.inputs.length, 0);
    assert.equal(Number(store.db.prepare('SELECT COUNT(*) AS n FROM projects').get()?.n), 0);
  } finally { store.close(); }
});

test('index build failures are distinct from query failures', async () => {
  const store = new Store(':memory:'), client = adapter();
  try {
    const report = await evaluateMemoryAcceptance(store, { ...client, async embed() { throw new Error('offline'); } },
      AbortSignal.timeout(30_000), 'test-adapter');
    assert.equal(report.buildFailure, 'unavailable');
    assert.equal(report.failures, report.queries);
    assert.equal(report.model, null);
    assert.deepEqual(report.lexical, report.hybrid);
  } finally { store.close(); }
});
