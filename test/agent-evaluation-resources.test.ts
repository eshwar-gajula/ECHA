import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareAgentEvaluations, runAgentEvaluation, type EvaluationDataset } from '../src/agent-evaluation.js';

const dataset: EvaluationDataset = { version: 'resource-test', cases: [{ id: 'case', category: 'chat', objective: 'Report OK',
  expected: { outcome: 'reported', answer: 'OK', requiredTools: [], allowedTools: [] }, timeoutMs: 1000 }] };

test('resource comparisons flag material client regressions and tolerate noise', async () => {
  const baseline = await runAgentEvaluation(dataset, { evidence: 'controlled-fixture', identity: 'resource-test',
    execute: async () => ({ outcome: 'reported', answer: 'OK', executedTools: [], modelCalls: 1, inputTokens: null, outputTokens: null }) });
  baseline.results[0]!.resources = { clientCpuMs: 10, clientPeakRssBytes: 100 * 1024 * 1024 };
  const candidate = structuredClone(baseline);
  candidate.results[0]!.resources = { clientCpuMs: 30, clientPeakRssBytes: 150 * 1024 * 1024 };
  assert.deepEqual(compareAgentEvaluations(baseline, candidate)[0]?.regressions, []);
  candidate.results[0]!.resources = { clientCpuMs: 31, clientPeakRssBytes: 151 * 1024 * 1024 };
  assert.deepEqual(compareAgentEvaluations(baseline, candidate)[0]?.regressions, ['client-cpu', 'client-peak-rss']);
  assert.deepEqual(compareAgentEvaluations(candidate, baseline)[0]?.regressions, []);
  delete candidate.results[0]!.resources;
  assert.deepEqual(compareAgentEvaluations(baseline, candidate)[0]?.regressions, ['resource-telemetry-lost']);
});

test('resource comparison supports explicit thresholds and rejects invalid limits', async () => {
  const baseline = await runAgentEvaluation(dataset, { evidence: 'controlled-fixture', identity: 'resource-test',
    execute: async () => ({ outcome: 'reported', answer: 'OK', executedTools: [], modelCalls: null, inputTokens: null, outputTokens: null }) });
  baseline.results[0]!.resources = { clientCpuMs: 100, clientPeakRssBytes: 1000 };
  const candidate = structuredClone(baseline);
  candidate.results[0]!.resources = { clientCpuMs: 151, clientPeakRssBytes: 1501 };
  const thresholds = { maxIncrease: 0.5, cpuFloorMs: 0, rssFloorBytes: 0 };
  assert.deepEqual(compareAgentEvaluations(baseline, candidate, 1, thresholds)[0]?.regressions, ['client-cpu', 'client-peak-rss']);
  for (const invalid of [{ ...thresholds, maxIncrease: NaN }, { ...thresholds, cpuFloorMs: -1 },
    { ...thresholds, rssFloorBytes: 0.5 }, { ...thresholds, rssFloorBytes: Infinity }]) {
    assert.throws(() => compareAgentEvaluations(baseline, candidate, 1, invalid), /INCOMPATIBLE/u);
  }
});
