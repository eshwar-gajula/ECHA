import assert from 'node:assert/strict';
import test from 'node:test';
import { compareStorageBenchmark } from '../scripts/benchmark-storage-support.js';

const workload = { rows: 50, iterations: 5, warmup: 1, reopenSamples: 5, eventPageSize: 50 };
const environment = { platform: 'win32', arch: 'x64', node: 'v24', cpu: 'test', logicalCpus: 8, totalMemoryBytes: 1000 };
const names = ['memory.list', 'memory.retrieve', 'events.firstPage', 'events.olderPage', 'messages.append', 'storage.reopen'];
const metrics = Object.fromEntries(names.map(name => [name, { count: 5, minMs: 1, p50Ms: 2, p95Ms: 4, maxMs: 4 }]));
const report = () => structuredClone({ schemaVersion: 1, workload, environment, metrics });

test('storage comparisons require matching hardware, runtime, workload and metric counts', () => {
  assert.deepEqual(compareStorageBenchmark(report(), workload, environment, metrics)['memory.list'], { p50DeltaMs: 0, p95DeltaMs: 0 });
  for (const change of [
    (r: ReturnType<typeof report>) => { r.environment.cpu = 'different'; },
    (r: ReturnType<typeof report>) => { r.environment.node = 'v25'; },
    (r: ReturnType<typeof report>) => { r.workload.eventPageSize = 10; },
    (r: ReturnType<typeof report>) => { r.metrics['memory.list']!.count = 4; },
    (r: ReturnType<typeof report>) => { r.metrics['memory.list']!.p95Ms = 1; }
  ]) {
    const baseline = report(); change(baseline);
    assert.throws(() => compareStorageBenchmark(baseline, workload, environment, metrics), /INCOMPATIBLE_BENCHMARK_BASELINE/u);
  }
});
