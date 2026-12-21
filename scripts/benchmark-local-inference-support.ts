import type { Distribution } from './benchmark-metrics.js';

/** Compare local inference measurements only for an equivalent endpoint and workload. */
export function compareLocalInferenceBenchmark(baseline: unknown, workload: Record<string, unknown>,
  environment: Record<string, unknown>, metrics: Record<string, Distribution>) {
  const invalid = (): never => { throw new Error('LOCAL_BENCHMARK_INCOMPATIBLE_BASELINE'); };
  const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : invalid();
  const report = record(baseline), priorWorkload = record(report.workload), priorEnvironment = record(report.environment), priorMetrics = record(report.metrics);
  if (report.schemaVersion !== 1 || Object.keys(priorMetrics).length !== 2) return invalid();
  if (typeof workload.modelDigest !== 'string' || !/^[a-f0-9]{64}$/u.test(workload.modelDigest)) return invalid();
  for (const key of ['model', 'modelDigest', 'endpointOrigin', 'iterations', 'warmup', 'maxOutputTokens'])
    if (workload[key] === undefined || priorWorkload[key] !== workload[key]) return invalid();
  for (const key of ['platform', 'arch', 'node', 'cpu', 'logicalCpus', 'totalMemoryBytes'])
    if (environment[key] === undefined || priorEnvironment[key] !== environment[key]) return invalid();
  const deltas: Record<string, { p50DeltaMs: number; p95DeltaMs: number }> = {};
  const round = (n: number) => Math.round(n * 1000) / 1000;
  for (const name of ['timeToFirstContent', 'totalInference']) {
    const prior = record(priorMetrics[name]), current = metrics[name];
    if (!current || prior.count !== workload.iterations || current.count !== workload.iterations ||
        typeof prior.p50Ms !== 'number' || !Number.isFinite(prior.p50Ms) || prior.p50Ms < 0 ||
        typeof prior.p95Ms !== 'number' || !Number.isFinite(prior.p95Ms) || prior.p95Ms < prior.p50Ms ||
        !Number.isFinite(current.p50Ms) || current.p50Ms < 0 || !Number.isFinite(current.p95Ms) || current.p95Ms < current.p50Ms) return invalid();
    deltas[name] = { p50DeltaMs: round(current.p50Ms - prior.p50Ms), p95DeltaMs: round(current.p95Ms - prior.p95Ms) };
  }
  return deltas;
}
