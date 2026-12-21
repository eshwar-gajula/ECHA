import assert from 'node:assert/strict';
import test from 'node:test';
import { parseBenchmarkOptions, summarizeSamples } from '../scripts/benchmark-metrics.js';

test('benchmark options are bounded and reject duplicates and unknown flags', () => {
  assert.deepEqual(parseBenchmarkOptions([]), { iterations: 50, warmup: 10, rows: 500 });
  assert.deepEqual(parseBenchmarkOptions(['--rows', '10', '--iterations', '5', '--warmup', '0', '--baseline', 'report.json']),
    { rows: 10, iterations: 5, warmup: 0, baseline: 'report.json' });
  for (const args of [['--rows', '5001'], ['--rows', '0'], ['--iterations', '4'], ['--warmup', '101'],
    ['--rows', '-1'], ['--rows', '1e3'], ['--rows'], ['--rows', '10', '--rows', '20'], ['constructor', '10']]) {
    assert.throws(() => parseBenchmarkOptions(args), /INVALID_BENCHMARK_ARGUMENTS/u);
  }
});

test('benchmark percentiles use nearest rank without mutating samples', () => {
  const samples = Array.from({ length: 20 }, (_, index) => 20 - index);
  assert.deepEqual(summarizeSamples(samples), { count: 20, minMs: 1, p50Ms: 10, p95Ms: 19, maxMs: 20 });
  assert.equal(samples[0], 20);
  assert.deepEqual(summarizeSamples([0.123456]), { count: 1, minMs: 0.123, p50Ms: 0.123, p95Ms: 0.123, maxMs: 0.123 });
  for (const invalid of [[], [NaN], [Infinity], [-1]]) assert.throws(() => summarizeSamples(invalid), /INVALID_BENCHMARK_SAMPLES/u);
});
