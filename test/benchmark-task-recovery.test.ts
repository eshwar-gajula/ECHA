import assert from 'node:assert/strict';
import test from 'node:test';
import { compareTaskRecoveryBaseline, parseTaskRecoveryOptions, taskRecoveryDistributions, taskRecoveryMetrics } from '../scripts/benchmark-task-recovery-support.js';

test('task recovery benchmark bounds workloads and rejects ambiguous arguments', () => {
  assert.deepEqual(parseTaskRecoveryOptions(['--rows', '100', '--iterations', '10', '--warmup', '0']), { rows: 100, iterations: 10, warmup: 0 });
  for (const args of [['--rows', '0'], ['--iterations', '501'], ['--warmup', '-1'], ['--rows', '10', '--rows', '20'], ['--baseline', '--rows'], ['--unknown', '1'], ['--rows']])
    assert.throws(() => parseTaskRecoveryOptions(args), /INVALID_TASK_BENCHMARK_ARGUMENTS/u);
});

test('baseline comparison validates complete metric sets, environment and workload', () => {
  const workload = { rows: 100, iterations: 5, warmup: 1 };
  const environment = { platform: 'fixture', arch: 'x64', node: 'v24', cpu: 'fixture', logicalCpus: 4, totalMemoryBytes: 1024 };
  const samples = Object.fromEntries(taskRecoveryMetrics.map(name => [name, [1, 2, 3, 4, 5]]));
  const metrics = taskRecoveryDistributions(samples, 5);
  assert.equal(metrics['task.block']?.p50Ms, 3); assert.equal(metrics['task.block']?.p95Ms, 5);
  const baseline = { schemaVersion: 1, benchmark: 'task-recovery-v1', workload, environment, metrics };
  assert.equal(compareTaskRecoveryBaseline(baseline, workload, environment, metrics)['task.block']?.p95DeltaMs, 0);
  for (const invalid of [null, { ...baseline, benchmark: 'other' }, { ...baseline, workload: { ...workload, rows: 99 } },
    { ...baseline, environment: { ...environment, cpu: 'different' } }, { ...baseline, metrics: {} },
    { ...baseline, metrics: { ...metrics, 'task.block': { count: 5, p50Ms: 5, p95Ms: 1 } } }])
    assert.throws(() => compareTaskRecoveryBaseline(invalid, workload, environment, metrics), /INCOMPATIBLE_TASK_BENCHMARK_BASELINE/u);
  assert.throws(() => taskRecoveryDistributions({ ...samples, 'task.block': [1] }, 5), /INVALID_TASK_BENCHMARK_SAMPLES/u);
});
