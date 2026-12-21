import type { Distribution } from './benchmark-metrics.js';

type StorageWorkload = { rows: number; iterations: number; warmup: number; reopenSamples: number; eventPageSize: number };
const metricNames = ['memory.list', 'memory.retrieve', 'events.firstPage', 'events.olderPage', 'messages.append', 'storage.reopen'];

/** Compare only equivalent workloads on the same runtime and hardware. */
export function compareStorageBenchmark(baseline: unknown, workload: StorageWorkload,
  environment: Record<string, unknown>, metrics: Record<string, Distribution>) {
  const invalid = (): never => { throw new Error('INCOMPATIBLE_BENCHMARK_BASELINE'); };
  const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : invalid();
  const report = record(baseline), priorWorkload = record(report.workload), priorEnv = record(report.environment), priorMetrics = record(report.metrics);
  if (report.schemaVersion !== 1 || Object.keys(priorMetrics).length !== metricNames.length ||
      Object.keys(metrics).length !== metricNames.length) return invalid();
  for (const key of ['rows', 'iterations', 'warmup', 'reopenSamples', 'eventPageSize'] as const) if (priorWorkload[key] !== workload[key]) return invalid();
  for (const key of ['platform', 'arch', 'node', 'cpu', 'logicalCpus', 'totalMemoryBytes'])
    if (environment[key] === undefined || priorEnv[key] !== environment[key]) return invalid();
  const deltas: Record<string, { p50DeltaMs: number; p95DeltaMs: number }> = {};
  const round = (n: number) => Math.round(n * 1000) / 1000;
  for (const name of metricNames) {
    const prior = record(priorMetrics[name]), current = metrics[name];
    const count = name === 'storage.reopen' ? workload.reopenSamples : workload.iterations;
    if (!current || prior.count !== count || current.count !== count || typeof prior.p50Ms !== 'number' ||
        !Number.isFinite(prior.p50Ms) || prior.p50Ms < 0 || typeof prior.p95Ms !== 'number' ||
        !Number.isFinite(prior.p95Ms) || prior.p95Ms < prior.p50Ms || !Number.isFinite(current.p50Ms) ||
        current.p50Ms < 0 || !Number.isFinite(current.p95Ms) || current.p95Ms < current.p50Ms) return invalid();
    deltas[name] = { p50DeltaMs: round(current.p50Ms - prior.p50Ms), p95DeltaMs: round(current.p95Ms - prior.p95Ms) };
  }
  return deltas;
}
