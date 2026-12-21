import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MODEL_QUALITY_HOLDOUT, runModelQualityEvaluation, scoreRetrieval } from '../src/model-quality-evaluation.js';

test('retrieval ranking metrics account for order, duplicates and missed relevant documents', () => {
  assert.deepEqual(scoreRetrieval(['a', 'a', 'x', 'b'], ['a', 'b'], 2), {
    recallAtK: 0.5, reciprocalRank: 1, ndcgAtK: 1 / (1 + 1 / Math.log2(3))
  });
  assert.deepEqual(scoreRetrieval(['x'], ['a'], 4), { recallAtK: 0, reciprocalRank: 0, ndcgAtK: 0 });
  assert.throws(() => scoreRetrieval([], [], 1));
  assert.throws(() => scoreRetrieval([], ['a'], 0));
});

test('duplicate results consume rank positions and cannot promote or double-count hits', () => {
  assert.deepEqual(scoreRetrieval(['x', 'x', 'a'], ['a'], 2), {
    recallAtK: 0, reciprocalRank: 0, ndcgAtK: 0
  });
  const delayed = scoreRetrieval(['x', 'x', 'a', 'a', 'b'], ['a', 'b'], 5);
  assert.equal(delayed.recallAtK, 1);
  assert.equal(delayed.reciprocalRank, 1 / 3);
  assert.equal(delayed.ndcgAtK, (1 / Math.log2(4) + 1 / Math.log2(6)) / (1 + 1 / Math.log2(3)));
  assert.equal(scoreRetrieval(['a', 'a', 'b'], ['a', 'b'], 2).recallAtK, 0.5);
});

test('quality evaluation scores exact text, schema and tool arguments and runs the actual local retrieval index', async () => {
  const report = await runModelQualityEvaluation({ evidence: 'controlled-fixture', execute: async item => {
    if (item.kind === 'tool') return { toolCalls: [{ type: 'function', function: { name: 'lookup_temperature', arguments: '{"city":"Oslo"}' } }] };
    if (item.kind === 'structured') return { content: '{"count":3,"color":"blue"}' };
    return { content: item.expected };
  } }, true, 1000);
  assert.equal(report.evidence, 'controlled-fixture');
  assert.equal(report.accuracy, 1);
  assert.ok(report.retrieval.every(result => result.recallAtK === 1));
  assert.match(report.datasetSha256, /^[a-f0-9]{64}$/u);
  assert.equal(report.results.length, MODEL_QUALITY_HOLDOUT.cases.length);
  assert.doesNotMatch(JSON.stringify(report), /lookup_temperature|Oslo|MAPLE/u);
});

test('invalid tool arguments and malformed JSON fail; cancellation and consent are bounded', async () => {
  let calls = 0, cancelled = 0;
  const adapter = { evidence: 'controlled-fixture' as const, execute: async (item: typeof MODEL_QUALITY_HOLDOUT.cases[number], signal: AbortSignal) => {
    calls++;
    if (item.kind === 'tool') return { toolCalls: [{ type: 'function', function: { name: 'lookup_temperature', arguments: '{"city":"Oslo","extra":true}' } }] };
    if (item.kind === 'structured') return { content: 'not JSON' };
    signal.addEventListener('abort', () => { cancelled++; }, { once: true });
    return new Promise<never>(() => {});
  } };
  await assert.rejects(runModelQualityEvaluation(adapter, false), /CONSENT/u);
  assert.equal(calls, 0);
  const report = await runModelQualityEvaluation(adapter, true, 1000);
  assert.equal(report.accuracy, 0);
  assert.equal(cancelled, 2);
  assert.equal(report.results.filter(result => result.outcome === 'timeout').length, 2);
});
