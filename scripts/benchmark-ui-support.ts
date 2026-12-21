import { summarizeSamples, type Distribution } from './benchmark-metrics.js';

export type UiBenchmarkOptions = { iterations: number; warmup: number; navigationBudgetMs: number; interactionBudgetMs: number; conversationOpenBudgetMs: number;
  baseline?: string; maxRegressionPercent?: number; regressionFloorMs?: number };
const requiredMetrics = ['home', 'activity', 'projects', 'tasks', 'conversation.open', 'conversation.scroll'] as const;

export function parseUiBenchmarkOptions(args: string[]): UiBenchmarkOptions {
  const options: UiBenchmarkOptions = { iterations: 30, warmup: 5, navigationBudgetMs: 5000, interactionBudgetMs: 250, conversationOpenBudgetMs: 1500 };
  const bounds = { '--iterations': ['iterations', 10, 200], '--warmup': ['warmup', 0, 50],
    '--navigation-budget-ms': ['navigationBudgetMs', 100, 60_000], '--interaction-budget-ms': ['interactionBudgetMs', 1, 10_000],
    '--conversation-open-budget-ms': ['conversationOpenBudgetMs', 10, 30_000],
    '--max-regression-percent': ['maxRegressionPercent', 0, 1000], '--regression-floor-ms': ['regressionFloorMs', 0, 30_000] } as const;
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i], value = args[i + 1];
    if (!key || !value || seen.has(key)) throw new Error('INVALID_UI_BENCHMARK_ARGUMENTS');
    seen.add(key);
    if (key === '--baseline') {
      if (value.startsWith('--') || value.length > 1024 || value.includes('\0')) throw new Error('INVALID_UI_BENCHMARK_ARGUMENTS');
      options.baseline = value; continue;
    }
    if (!Object.hasOwn(bounds, key) || !/^\d+$/u.test(value)) throw new Error('INVALID_UI_BENCHMARK_ARGUMENTS');
    const [field, min, max] = bounds[key as keyof typeof bounds];
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < min || number > max) throw new Error('INVALID_UI_BENCHMARK_ARGUMENTS');
    options[field] = number;
  }
  if ((options.maxRegressionPercent !== undefined || options.regressionFloorMs !== undefined) && !options.baseline ||
      options.regressionFloorMs !== undefined && options.maxRegressionPercent === undefined) throw new Error('INVALID_UI_BENCHMARK_ARGUMENTS');
  return options;
}

/** Flag a regression only when both the relative and absolute thresholds are exceeded. */
export function evaluateUiRegression(baseline: unknown, navigationMs: number, metrics: Record<string, Distribution>,
  maxPercent: number, floorMs: number) {
  if (!Number.isFinite(maxPercent) || maxPercent < 0 || maxPercent > 1000 || !Number.isFinite(floorMs) || floorMs < 0 || floorMs > 30_000 ||
      !baseline || typeof baseline !== 'object' || !('navigationMs' in baseline) || !('metrics' in baseline)) throw new Error('INCOMPATIBLE_UI_BENCHMARK_BASELINE');
  const prior = baseline as { navigationMs: number; metrics: Record<string, Distribution> };
  const compare = (before: number, after: number) => {
    if (!Number.isFinite(before) || before <= 0 || !Number.isFinite(after) || after <= 0) throw new Error('INCOMPATIBLE_UI_BENCHMARK_BASELINE');
    const deltaMs = Math.round((after - before) * 1000) / 1000;
    const percent = Math.round((after / before - 1) * 10000) / 100;
    return { deltaMs, percent, regressed: deltaMs > floorMs && percent > maxPercent };
  };
  const checks: Record<string, ReturnType<typeof compare>> = { navigation: compare(prior.navigationMs, navigationMs) };
  for (const name of requiredMetrics) checks[name] = compare(prior.metrics?.[name]?.p95Ms, metrics[name]?.p95Ms);
  return { maxPercent, floorMs, checks, passed: Object.values(checks).every(check => !check.regressed) };
}

/** Compare complete production UI runs only when their workload and environment match. */
export function compareUiBenchmark(baseline: unknown, options: UiBenchmarkOptions, environment: Record<string, unknown>,
  navigationMs: number, metrics: Record<string, Distribution>) {
  const invalid = (): never => { throw new Error('INCOMPATIBLE_UI_BENCHMARK_BASELINE'); };
  const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : invalid();
  const report = record(baseline), workload = record(report.workload), priorEnvironment = record(report.environment), priorMetrics = record(report.metrics);
  if (report.schemaVersion !== 1 || workload.messages !== 1000 || workload.iterations !== options.iterations || workload.warmup !== options.warmup ||
      !Number.isFinite(navigationMs) || navigationMs <= 0 || typeof report.navigationMs !== 'number' || !Number.isFinite(report.navigationMs) || report.navigationMs <= 0) return invalid();
  for (const key of ['platform', 'arch', 'node', 'browser', 'browserVersion', 'cpu', 'totalMemoryBytes']) {
    if (environment[key] === undefined || priorEnvironment[key] !== environment[key]) return invalid();
  }
  const round = (value: number) => Math.round(value * 1000) / 1000;
  const deltas: Record<string, { p50DeltaMs: number; p95DeltaMs: number }> = {};
  if (Object.keys(priorMetrics).length !== requiredMetrics.length || Object.keys(metrics).length !== requiredMetrics.length) return invalid();
  for (const name of requiredMetrics) {
    const prior = record(priorMetrics[name]), current = metrics[name];
    if (!current || prior.count !== options.iterations || current.count !== options.iterations ||
        typeof prior.p50Ms !== 'number' || !Number.isFinite(prior.p50Ms) || prior.p50Ms < 0 ||
        typeof prior.p95Ms !== 'number' || !Number.isFinite(prior.p95Ms) || prior.p95Ms < prior.p50Ms ||
        !Number.isFinite(current.p50Ms) || current.p50Ms < 0 || !Number.isFinite(current.p95Ms) || current.p95Ms < current.p50Ms) return invalid();
    deltas[name] = { p50DeltaMs: round(current.p50Ms - prior.p50Ms), p95DeltaMs: round(current.p95Ms - prior.p95Ms) };
  }
  return { navigationDeltaMs: round(navigationMs - report.navigationMs), metrics: deltas };
}

export function evaluateUiBudgets(navigationMs: number, interactions: Record<string, number[]>, options: UiBenchmarkOptions) {
  if (!Number.isFinite(navigationMs) || navigationMs <= 0 || Object.keys(interactions).length !== requiredMetrics.length ||
      requiredMetrics.some(key => !Object.hasOwn(interactions, key))) throw new Error('INVALID_UI_BENCHMARK_SAMPLES');
  const metrics = Object.fromEntries(Object.entries(interactions).map(([key, values]) => {
    if (!(requiredMetrics as readonly string[]).includes(key) || values.length !== options.iterations) throw new Error('INVALID_UI_BENCHMARK_SAMPLES');
    return [key, summarizeSamples(values)];
  }));
  const checks = { navigation: { ms: navigationMs, budgetMs: options.navigationBudgetMs, passed: navigationMs <= options.navigationBudgetMs },
    ...Object.fromEntries(Object.entries(metrics).map(([key, value]) => {
      const budgetMs = key === 'conversation.open' ? options.conversationOpenBudgetMs : options.interactionBudgetMs;
      return [key, { ms: value.p95Ms, budgetMs, passed: value.p95Ms <= budgetMs }];
    })) };
  return { navigationMs, metrics, checks, passed: Object.values(checks).every(check => check.passed) };
}
