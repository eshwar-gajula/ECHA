import assert from 'node:assert/strict';
import { test } from 'node:test';
import { concurrentUiResult, parseConcurrentOptions } from '../scripts/benchmark-concurrent-support.js';

test('concurrent workload options are bounded and unambiguous', () => {
  assert.deepEqual(parseConcurrentOptions(['--iterations', '5', '--warmup', '0', '--files', '64', '--max-ui-p95-ms', '50']),
    { iterations: 5, warmup: 0, files: 64, maxUiP95Ms: 50 });
  for (const args of [['--iterations', '4'], ['--files', '65'], ['--warmup', '-1'], ['--unknown', '1'],
    ['--iterations'], ['--iterations', '5', '--iterations', '6'], ['--max-ui-p95-ms', '1e3']]) {
    assert.throws(() => parseConcurrentOptions(args), /INVALID_CONCURRENT_BENCHMARK_ARGUMENTS/u);
  }
});

test('concurrent UI gate uses loaded p95 and requires complete finite samples', () => {
  const options = parseConcurrentOptions(['--iterations', '5', '--max-ui-p95-ms', '100']);
  const baseline = [10, 10, 10, 10, 10];
  assert.equal(concurrentUiResult(baseline, [20, 20, 20, 20, 100], options).passed, true);
  assert.equal(concurrentUiResult(baseline, [20, 20, 20, 20, 101], options).passed, false);
  assert.throws(() => concurrentUiResult(baseline, [1], options));
  assert.throws(() => concurrentUiResult(baseline, [1, 1, 1, 1, NaN], options));
});
