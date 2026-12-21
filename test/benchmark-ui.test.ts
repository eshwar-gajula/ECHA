import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareUiBenchmark, evaluateUiBudgets, evaluateUiRegression, parseUiBenchmarkOptions } from '../scripts/benchmark-ui-support.js';

test('UI benchmark options reject unbounded and ambiguous input', () => {
  assert.equal(parseUiBenchmarkOptions(['--iterations', '10']).iterations, 10);
  for (const args of [['--iterations', '201'], ['--warmup', '-1'], ['--unknown', '1'], ['--iterations'],
    ['--iterations', '10', '--iterations', '11'], ['--navigation-budget-ms', '0']]) {
    assert.throws(() => parseUiBenchmarkOptions(args), /INVALID_UI_BENCHMARK_ARGUMENTS/u);
  }
});

test('UI benchmark reports independent navigation and interaction budgets', () => {
  const options = parseUiBenchmarkOptions(['--iterations', '10', '--navigation-budget-ms', '1000', '--interaction-budget-ms', '50']);
  const values = (n: number) => Array<number>(10).fill(n);
  const samples = { home: values(20), activity: values(51), projects: values(20), tasks: values(20),
    'conversation.open': values(100), 'conversation.scroll': values(25) };
  const result = evaluateUiBudgets(900, samples, options);
  assert.equal(result.checks.navigation.passed, true);
  assert.equal(result.checks.home?.passed, true);
  assert.equal(result.checks.activity?.passed, false);
  assert.equal(result.passed, false);
  assert.throws(() => evaluateUiBudgets(0, samples, options));
  assert.throws(() => evaluateUiBudgets(1, { home: [1] }, options));
  assert.throws(() => evaluateUiBudgets(1, { unknown: Array(10).fill(1) as number[] }, options));
  assert.throws(() => evaluateUiBudgets(1, { home: values(20) }, options));
  const conversation = evaluateUiBudgets(900, samples, options);
  assert.equal(conversation.checks['conversation.open']?.passed, true);
  assert.equal(conversation.checks['conversation.open']?.budgetMs, 1500);
  assert.equal(conversation.checks['conversation.scroll']?.passed, true);
});

test('UI comparison rejects incompatible hardware, workloads and incomplete metrics', () => {
  const options = parseUiBenchmarkOptions(['--iterations', '10', '--baseline', 'prior.json']);
  assert.equal(options.baseline, 'prior.json');
  for (const value of ['--iterations', 'x'.repeat(1025), 'bad\0path']) {
    assert.throws(() => parseUiBenchmarkOptions(['--baseline', value]));
  }
  const names = ['home', 'activity', 'projects', 'tasks', 'conversation.open', 'conversation.scroll'];
  const samples = Object.fromEntries(names.map(name => [name, Array<number>(10).fill(20)]));
  const metrics = evaluateUiBudgets(100, samples, options).metrics;
  const environment = { platform: 'win32', arch: 'x64', node: 'v24', browser: 'Edge', browserVersion: '1', cpu: 'fixture', totalMemoryBytes: 1024 };
  const baseline = { schemaVersion: 1, workload: { iterations: 10, warmup: 5, messages: 1000 }, environment, navigationMs: 90, metrics };
  const comparison = compareUiBenchmark(baseline, options, environment, 100, metrics);
  assert.equal(comparison.navigationDeltaMs, 10);
  assert.equal(comparison.metrics.home?.p95DeltaMs, 0);
  for (const changed of [{ ...baseline, environment: { ...environment, browserVersion: '2' } },
    { ...baseline, workload: { ...baseline.workload, messages: 10 } }, { ...baseline, metrics: {} },
    { ...baseline, navigationMs: NaN }, { ...baseline, metrics: { ...metrics, home: { ...metrics.home, count: 1 } } }]) {
    assert.throws(() => compareUiBenchmark(changed, options, environment, 100, metrics), /INCOMPATIBLE_UI_BENCHMARK_BASELINE/u);
  }
});

test('UI regression gate requires a baseline and both relative and absolute increases', () => {
  assert.throws(() => parseUiBenchmarkOptions(['--max-regression-percent', '10']));
  assert.throws(() => parseUiBenchmarkOptions(['--baseline', 'prior', '--regression-floor-ms', '10']));
  assert.equal(parseUiBenchmarkOptions(['--baseline', 'prior', '--max-regression-percent', '10']).maxRegressionPercent, 10);
  const names = ['home', 'activity', 'projects', 'tasks', 'conversation.open', 'conversation.scroll'];
  const metrics = (value: number) => Object.fromEntries(names.map(name => [name, { count: 10, minMs: value, p50Ms: value, p95Ms: value, maxMs: value }]));
  const baseline = { navigationMs: 100, metrics: metrics(20) };
  assert.equal(evaluateUiRegression(baseline, 105, metrics(25), 10, 10).passed, true);
  const result = evaluateUiRegression(baseline, 105, metrics(35), 10, 10);
  assert.equal(result.passed, false); assert.equal(result.checks.home?.regressed, true);
  assert.equal(result.checks.navigation?.regressed, false);
  assert.throws(() => evaluateUiRegression({ navigationMs: 100, metrics: {} }, 105, metrics(20), 10, 10));
});
