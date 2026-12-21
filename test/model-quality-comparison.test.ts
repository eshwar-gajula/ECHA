import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { MODEL_QUALITY_HOLDOUT, runModelQualityEvaluation } from '../src/model-quality-evaluation.js';
import { compareModelQualityReports, validateModelQualityReport } from '../src/model-quality-comparison.js';
import { isQualityRunIdentity, qualityRunIdentity } from '../src/quality-run-identity.js';

async function report() {
  return runModelQualityEvaluation({ evidence: 'controlled-fixture', async execute(item) {
    if (item.kind === 'tool') return { toolCalls: [{ type: 'function', function: { name: 'lookup_temperature', arguments: '{"city":"Oslo"}' } }] };
    return { content: item.kind === 'structured' ? '{"color":"blue","count":3}' : item.expected };
  } }, true);
}

test('quality comparison detects per-case correctness, reliability, latency and retrieval regressions', async () => {
  const baseline = await report();
  assert.equal(validateModelQualityReport(baseline).accuracy, 1);
  const candidate = structuredClone(baseline);
  candidate.results[0]!.correct = false; candidate.results[0]!.outcome = 'timeout'; candidate.results[0]!.elapsedMs += 10_000;
  candidate.accuracy = (candidate.results.length - 1) / candidate.results.length;
  candidate.retrieval[0]!.recallAtK = 0; candidate.retrieval[0]!.reciprocalRank = 0; candidate.retrieval[0]!.ndcgAtK = 0;
  const comparison = compareModelQualityReports(baseline, candidate);
  assert.equal(comparison.passed, false);
  assert.deepEqual(comparison.results[0]?.regressions, ['correctness', 'reliability', 'latency']);
  assert.deepEqual(comparison.retrieval[0]?.regressions, ['recallAtK', 'reciprocalRank', 'ndcgAtK']);
  assert.equal(compareModelQualityReports(baseline, baseline).passed, true);
});

test('quality comparison rejects incompatible, duplicate and inconsistent reports', async () => {
  const baseline = await report();
  for (const mutate of [
    (r: typeof baseline) => { r.datasetSha256 = '0'.repeat(64); },
    (r: typeof baseline) => { r.results[0]!.id = r.results[1]!.id; },
    (r: typeof baseline) => { r.results[0]!.elapsedMs = NaN; },
    (r: typeof baseline) => { r.retrieval[0]!.ndcgAtK = -1; },
    (r: typeof baseline) => { r.accuracy = 0; }
  ]) {
    const malformed = structuredClone(baseline); mutate(malformed);
    assert.throws(() => compareModelQualityReports(baseline, malformed), /INVALID_MODEL_QUALITY_REPORT/u);
  }
  assert.equal(baseline.results.length, MODEL_QUALITY_HOLDOUT.cases.length);
  assert.throws(() => compareModelQualityReports(baseline, { ...baseline, evidence: 'live-local-ollama' }), /INCOMPATIBLE/u);
});

test('quality runs retain safe model identity and require matching environments while allowing different models', async () => {
  const digest = 'a'.repeat(64);
  const identity = qualityRunIdentity('model-a:3b', { modelfile: `FROM C:\\private\\models\\sha256-${digest}\nPARAMETER secret-value` });
  assert.equal(identity.modelWeightsSha256, digest);
  assert.ok(isQualityRunIdentity(identity));
  assert.doesNotMatch(JSON.stringify(identity), /private|secret-value/u);
  assert.equal(qualityRunIdentity('model-b', {}).modelWeightsSha256, null);
  assert.throws(() => qualityRunIdentity('model:cloud', {}));
  const base = { ...await report(), evidence: 'live-local-ollama' as const, runIdentity: identity };
  const candidate = { ...base, runIdentity: { ...identity, model: 'model-b', modelWeightsSha256: 'b'.repeat(64) } };
  assert.deepEqual(compareModelQualityReports(base, candidate).identity, { baselineModel: 'model-a:3b', candidateModel: 'model-b',
    modelWeightsVerified: true, environmentMatched: true });
  assert.throws(() => compareModelQualityReports(base, { ...candidate, runIdentity: { ...candidate.runIdentity,
    environment: { ...identity.environment, memoryGiB: identity.environment.memoryGiB + 1 } } }), /INCOMPATIBLE_QUALITY_ENVIRONMENT/u);
  assert.throws(() => compareModelQualityReports(base, { ...base, runIdentity: undefined }), /IDENTITY_REQUIRED/u);
  assert.throws(() => validateModelQualityReport({ ...base, runIdentity: { ...identity, modelWeightsSha256: 'secret' } }), /INVALID/u);
});

test('comparison CLI returns machine-readable status and rejects invalid files without printing paths', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'echa-quality-compare-'));
  try {
  const baseline = await report();
  const path = join(directory, 'baseline.json'), bad = join(directory, 'invalid.json');
  await writeFile(path, JSON.stringify(baseline)); await writeFile(bad, '{bad');
  const run = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', 'scripts/compare-model-quality.ts', ...args], { encoding: 'utf8' });
  const passed = run(path, path); assert.equal(passed.status, 0, passed.stderr); assert.equal(JSON.parse(passed.stdout).passed, true);
  const failed = run(path, bad); assert.equal(failed.status, 2); assert.ok(!failed.stderr.includes(directory));
  } finally { await rm(directory, { recursive: true, force: true }); }
});
