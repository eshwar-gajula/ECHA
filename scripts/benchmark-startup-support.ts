import { summarizeSamples, type Distribution } from './benchmark-metrics.js';

export type StartupBenchmarkOptions = { starts: number; requests: number; warmup: number; messages: number; startupBudgetMs: number; responseBudgetMs: number; baseline?: string;
  maxRegressionPercent?: number; regressionFloorMs?: number };

const startupMetricNames = ['startup.freshDatabase', 'startup.existingDatabase', 'http.health', 'http.messages', 'http.events'] as const;

export function parseStartupBenchmarkOptions(args: string[]): StartupBenchmarkOptions {
  const options: StartupBenchmarkOptions = { starts: 3, requests: 50, warmup: 5, messages: 1000, startupBudgetMs: 5000, responseBudgetMs: 250 };
  const bounds = {
    '--starts': ['starts', 2, 10], '--requests': ['requests', 10, 500], '--warmup': ['warmup', 0, 50],
    '--messages': ['messages', 100, 5000], '--startup-budget-ms': ['startupBudgetMs', 100, 60_000],
    '--response-budget-ms': ['responseBudgetMs', 1, 30_000],
    '--max-regression-percent': ['maxRegressionPercent', 0, 1000], '--regression-floor-ms': ['regressionFloorMs', 0, 30_000]
  } as const;
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i], value = args[i + 1];
    if (!flag || !value || seen.has(flag)) throw new Error('INVALID_STARTUP_BENCHMARK_ARGUMENTS');
    seen.add(flag);
    if (flag === '--baseline') {
      if (value.startsWith('--') || value.length > 1024 || value.includes('\0')) throw new Error('INVALID_STARTUP_BENCHMARK_ARGUMENTS');
      options.baseline = value; continue;
    }
    if (!Object.hasOwn(bounds, flag) || !/^\d+$/u.test(value)) throw new Error('INVALID_STARTUP_BENCHMARK_ARGUMENTS');
    const [key, min, max] = bounds[flag as keyof typeof bounds];
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < min || number > max) throw new Error('INVALID_STARTUP_BENCHMARK_ARGUMENTS');
    options[key] = number;
  }
  if ((options.maxRegressionPercent !== undefined || options.regressionFloorMs !== undefined) && !options.baseline ||
      options.regressionFloorMs !== undefined && options.maxRegressionPercent === undefined) {
    throw new Error('INVALID_STARTUP_BENCHMARK_ARGUMENTS');
  }
  return options;
}

/** A regression requires both a relative and an absolute increase in p95. */
export function evaluateStartupRegression(deltas: ReturnType<typeof compareStartupBenchmark>, current: Record<string, Distribution>,
  maxPercent: number, floorMs: number) {
  if (!Number.isFinite(maxPercent) || maxPercent < 0 || maxPercent > 1000 || !Number.isFinite(floorMs) || floorMs < 0 || floorMs > 30_000) {
    throw new Error('INCOMPATIBLE_STARTUP_BENCHMARK_BASELINE');
  }
  const checks: Record<string, { deltaMs: number; percent: number; regressed: boolean }> = {};
  for (const name of startupMetricNames) {
    const deltaMs = deltas[name]?.p95DeltaMs, after = current[name]?.p95Ms;
    const before = after === undefined || deltaMs === undefined ? NaN : after - deltaMs;
    if (!Number.isFinite(before) || before <= 0 || !Number.isFinite(after) || after! <= 0 || !Number.isFinite(deltaMs)) {
      throw new Error('INCOMPATIBLE_STARTUP_BENCHMARK_BASELINE');
    }
    const percent = Math.round((after! / before - 1) * 10000) / 100;
    checks[name] = { deltaMs: deltaMs!, percent, regressed: deltaMs! > floorMs && percent > maxPercent };
  }
  return { maxPercent, floorMs, checks, passed: Object.values(checks).every(check => !check.regressed) };
}

export function evaluateStartupBudgets(samples: Record<string, number[]>, options: StartupBenchmarkOptions) {
  const required = startupMetricNames;
  if (Object.keys(samples).length !== required.length || required.some(name => !Object.hasOwn(samples, name))) {
    throw new Error('INVALID_STARTUP_BENCHMARK_METRIC');
  }
  const metrics: Record<string, Distribution> = {};
  const checks: Record<string, { p95Ms: number; budgetMs: number; passed: boolean }> = {};
  for (const [name, values] of Object.entries(samples)) {
    if (values.length !== (name.startsWith('startup.') ? options.starts : options.requests)) throw new Error('INVALID_STARTUP_BENCHMARK_SAMPLES');
    const distribution = summarizeSamples(values);
    const budgetMs = name.startsWith('startup.') ? options.startupBudgetMs : options.responseBudgetMs;
    metrics[name] = distribution;
    checks[name] = { p95Ms: distribution.p95Ms, budgetMs, passed: distribution.p95Ms <= budgetMs };
  }
  return { metrics, checks, passed: Object.values(checks).every(check => check.passed) };
}

/** Compare complete runs on matching hardware and workloads. Reports signed deltas in milliseconds. */
export function compareStartupBenchmark(baseline: unknown, workload: StartupBenchmarkOptions, environment: Record<string, unknown>,
  current: Record<string, Distribution>) {
  const invalid = (): never => { throw new Error('INCOMPATIBLE_STARTUP_BENCHMARK_BASELINE'); };
  if (!baseline || typeof baseline !== 'object' || Array.isArray(baseline)) return invalid();
  const report = baseline as Record<string, unknown>;
  if (report.schemaVersion !== 1 || !report.workload || typeof report.workload !== 'object' ||
      !report.environment || typeof report.environment !== 'object' || !report.metrics || typeof report.metrics !== 'object') return invalid();
  const priorWorkload = report.workload as Record<string, unknown>, priorEnvironment = report.environment as Record<string, unknown>;
  for (const key of ['starts', 'requests', 'warmup', 'messages'] as const) if (priorWorkload[key] !== workload[key]) return invalid();
  for (const key of ['platform', 'arch', 'node', 'cpu', 'logicalCpus', 'totalMemoryBytes']) {
    if (environment[key] === undefined || priorEnvironment[key] !== environment[key]) return invalid();
  }
  const priorMetrics = report.metrics as Record<string, unknown>;
  const deltas: Record<string, { p50DeltaMs: number; p95DeltaMs: number }> = {};
  for (const name of startupMetricNames) {
    const prior = priorMetrics[name], now = current[name];
    if (!prior || typeof prior !== 'object' || !now) return invalid();
    const sample = prior as Record<string, unknown>;
    if (sample.count !== now.count || typeof sample.p50Ms !== 'number' || !Number.isFinite(sample.p50Ms) || sample.p50Ms < 0 ||
        typeof sample.p95Ms !== 'number' || !Number.isFinite(sample.p95Ms) || sample.p95Ms < sample.p50Ms) return invalid();
    const round = (value: number) => Math.round(value * 1000) / 1000;
    deltas[name] = { p50DeltaMs: round(now.p50Ms - sample.p50Ms), p95DeltaMs: round(now.p95Ms - sample.p95Ms) };
  }
  return deltas;
}
