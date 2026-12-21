import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareStartupBenchmark, evaluateStartupBudgets, evaluateStartupRegression, parseStartupBenchmarkOptions } from '../scripts/benchmark-startup-support.js';

test('startup benchmark arguments are bounded and reject ambiguous inputs', () => {
  const options = parseStartupBenchmarkOptions(['--starts', '2', '--messages', '100', '--response-budget-ms', '10']);
  assert.equal(options.starts, 2);
  assert.equal(options.messages, 100);
  assert.equal(options.responseBudgetMs, 10);
  for (const args of [['--starts', '0'], ['--requests', '501'], ['--messages', '100000'], ['--warmup', '-1'],
    ['--starts', '2', '--starts', '3'], ['--unknown', '2'], ['--starts'], ['--starts', '2e0']]) {
    assert.throws(() => parseStartupBenchmarkOptions(args), /INVALID_STARTUP_BENCHMARK_ARGUMENTS/u);
  }
});

test('startup regression gates require a matched baseline and both thresholds', () => {
  for (const args of [['--max-regression-percent', '10'], ['--baseline', 'prior', '--regression-floor-ms', '1'],
    ['--baseline', 'prior', '--max-regression-percent', '1001']]) {
    assert.throws(() => parseStartupBenchmarkOptions(args), /INVALID_STARTUP_BENCHMARK_ARGUMENTS/u);
  }
  const options = parseStartupBenchmarkOptions(['--baseline', 'prior', '--max-regression-percent', '20', '--regression-floor-ms', '5']);
  assert.equal(options.maxRegressionPercent, 20);
  assert.equal(options.regressionFloorMs, 5);
  const names = ['startup.freshDatabase', 'startup.existingDatabase', 'http.health', 'http.messages', 'http.events'];
  const metrics = Object.fromEntries(names.map(name => [name, { count: 10, minMs: 10, p50Ms: 10, p95Ms: 30, maxMs: 30 }]));
  const deltas = Object.fromEntries(names.map(name => [name, { p50DeltaMs: 0, p95DeltaMs: 10 }]));
  assert.equal(evaluateStartupRegression(deltas, metrics, 20, 5).passed, false);
  assert.equal(evaluateStartupRegression(deltas, metrics, 50, 5).passed, true);
  assert.equal(evaluateStartupRegression(deltas, metrics, 20, 10).passed, true);
  assert.throws(() => evaluateStartupRegression({}, metrics, 20, 5), /INCOMPATIBLE_STARTUP_BENCHMARK_BASELINE/u);
});

test('startup comparison requires matching workload, hardware and complete samples', () => {
  const options = parseStartupBenchmarkOptions(['--starts', '2', '--requests', '10', '--baseline', 'prior.json']);
  const samples = { 'startup.freshDatabase': [10, 20], 'startup.existingDatabase': [8, 16],
    'http.health': Array<number>(10).fill(2), 'http.messages': Array<number>(10).fill(3), 'http.events': Array<number>(10).fill(4) };
  const metrics = evaluateStartupBudgets(samples, options).metrics;
  const environment = { platform: 'win32', arch: 'x64', node: 'v24', cpu: 'fixture', logicalCpus: 4, totalMemoryBytes: 1024 };
  const baseline = { schemaVersion: 1, workload: options, environment, metrics };
  assert.equal(compareStartupBenchmark(baseline, options, environment, metrics)['http.health']?.p95DeltaMs, 0);
  assert.throws(() => compareStartupBenchmark({ ...baseline, environment: { ...environment, cpu: 'other' } }, options, environment, metrics));
  assert.throws(() => compareStartupBenchmark({ ...baseline, workload: { ...options, messages: 1 } }, options, environment, metrics));
  assert.throws(() => compareStartupBenchmark({ ...baseline, metrics: {} }, options, environment, metrics));
  assert.throws(() => parseStartupBenchmarkOptions(['--baseline', '--starts']));
});

test('startup benchmark checks nearest-rank p95 against independent budgets', () => {
  const options = parseStartupBenchmarkOptions(['--starts', '2', '--requests', '10', '--startup-budget-ms', '1000', '--response-budget-ms', '10']);
  const samples = { 'startup.freshDatabase': [800, 1001], 'startup.existingDatabase': [700, 750],
    'http.health': Array<number>(10).fill(1), 'http.messages': [1, 2, 3, 10, 1, 2, 3, 4, 5, 6], 'http.events': Array<number>(10).fill(2) };
  const result = evaluateStartupBudgets(samples, options);
  assert.equal(result.metrics['startup.freshDatabase']?.p95Ms, 1001);
  assert.equal(result.checks['startup.freshDatabase']?.passed, false);
  assert.equal(result.checks['http.messages']?.passed, true);
  assert.equal(result.passed, false);
  assert.throws(() => evaluateStartupBudgets({}, options));
  assert.throws(() => evaluateStartupBudgets({ 'unknown': [1] }, options));
  assert.throws(() => evaluateStartupBudgets({ 'http.health': [] }, options));
  assert.throws(() => evaluateStartupBudgets({ ...samples, 'http.events': [1] }, options), /INVALID_STARTUP_BENCHMARK_SAMPLES/u);
  const { 'http.events': _omitted, ...incomplete } = samples;
  assert.throws(() => evaluateStartupBudgets(incomplete, options), /INVALID_STARTUP_BENCHMARK_METRIC/u);
});
