import { summarizeSamples, type Distribution } from './benchmark-metrics.js';

export type TaskRecoveryWorkload = { rows: number; iterations: number; warmup: number };
export const taskRecoveryMetrics = ['task.createAndStart', 'task.block', 'recovery.uncertainEffect'] as const;

export function parseTaskRecoveryOptions(args: string[]): TaskRecoveryWorkload & { baseline?: string } {
  const options: TaskRecoveryWorkload & { baseline?: string } = { rows: 500, iterations: 50, warmup: 10 };
  const bounds = { '--rows': ['rows', 10, 5000], '--iterations': ['iterations', 5, 500], '--warmup': ['warmup', 0, 100] } as const;
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i], value = args[i + 1];
    if (!flag || !value || seen.has(flag)) throw new Error('INVALID_TASK_BENCHMARK_ARGUMENTS');
    seen.add(flag);
    if (flag === '--baseline') {
      if (value.startsWith('--') || value.length > 1024 || value.includes('\0')) throw new Error('INVALID_TASK_BENCHMARK_ARGUMENTS');
      options.baseline = value; continue;
    }
    if (!Object.hasOwn(bounds, flag) || !/^\d+$/u.test(value)) throw new Error('INVALID_TASK_BENCHMARK_ARGUMENTS');
    const [key, min, max] = bounds[flag as keyof typeof bounds], n = Number(value);
    if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error('INVALID_TASK_BENCHMARK_ARGUMENTS');
    options[key] = n;
  }
  return options;
}

export function taskRecoveryDistributions(samples: Record<string, number[]>, iterations: number): Record<string, Distribution> {
  if (Object.keys(samples).length !== taskRecoveryMetrics.length || taskRecoveryMetrics.some(name => samples[name]?.length !== iterations))
    throw new Error('INVALID_TASK_BENCHMARK_SAMPLES');
  return Object.fromEntries(taskRecoveryMetrics.map(name => [name, summarizeSamples(samples[name]!) ]));
}

/** Reject comparisons across workload, runtime and hardware changes. */
export function compareTaskRecoveryBaseline(baseline: unknown, workload: TaskRecoveryWorkload,
  environment: Record<string, unknown>, metrics: Record<string, Distribution>) {
  const invalid = (): never => { throw new Error('INCOMPATIBLE_TASK_BENCHMARK_BASELINE'); };
  if (!baseline || typeof baseline !== 'object' || Array.isArray(baseline)) return invalid();
  const report = baseline as Record<string, unknown>;
  if (report.schemaVersion !== 1 || report.benchmark !== 'task-recovery-v1' || !report.workload ||
      typeof report.workload !== 'object' || !report.environment || typeof report.environment !== 'object' ||
      !report.metrics || typeof report.metrics !== 'object') return invalid();
  const previousWorkload = report.workload as Record<string, unknown>, previousEnv = report.environment as Record<string, unknown>;
  for (const key of ['rows', 'iterations', 'warmup'] as const) if (previousWorkload[key] !== workload[key]) return invalid();
  for (const key of ['platform', 'arch', 'node', 'cpu', 'logicalCpus', 'totalMemoryBytes'])
    if (environment[key] === undefined || previousEnv[key] !== environment[key]) return invalid();
  const previous = report.metrics as Record<string, unknown>, deltas: Record<string, { p50DeltaMs: number; p95DeltaMs: number }> = {};
  const round = (n: number) => Math.round(n * 1000) / 1000;
  if (Object.keys(previous).length !== taskRecoveryMetrics.length) return invalid();
  for (const name of taskRecoveryMetrics) {
    const before = previous[name], after = metrics[name];
    if (!before || typeof before !== 'object' || !after) return invalid();
    const sample = before as Record<string, unknown>;
    if (sample.count !== workload.iterations || after.count !== workload.iterations || typeof sample.p50Ms !== 'number' ||
        !Number.isFinite(sample.p50Ms) || sample.p50Ms < 0 || typeof sample.p95Ms !== 'number' ||
        !Number.isFinite(sample.p95Ms) || sample.p95Ms < sample.p50Ms) return invalid();
    deltas[name] = { p50DeltaMs: round(after.p50Ms - sample.p50Ms), p95DeltaMs: round(after.p95Ms - sample.p95Ms) };
  }
  return deltas;
}
