import { summarizeSamples, type Distribution } from './benchmark-metrics.js';

export type ConcurrentOptions = { iterations: number; warmup: number; files: number; maxUiP95Ms: number };

export function parseConcurrentOptions(args: string[]): ConcurrentOptions {
  const options: ConcurrentOptions = { iterations: 10, warmup: 2, files: 24, maxUiP95Ms: 1000 };
  const bounds = { '--iterations': ['iterations', 5, 50], '--warmup': ['warmup', 0, 10],
    '--files': ['files', 2, 64], '--max-ui-p95-ms': ['maxUiP95Ms', 50, 10_000] } as const;
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i], value = args[i + 1];
    if (!key || !value || seen.has(key) || !Object.hasOwn(bounds, key) || !/^\d+$/u.test(value)) throw new Error('INVALID_CONCURRENT_BENCHMARK_ARGUMENTS');
    seen.add(key);
    const [field, min, max] = bounds[key as keyof typeof bounds];
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error('INVALID_CONCURRENT_BENCHMARK_ARGUMENTS');
    options[field] = n;
  }
  return options;
}

export function concurrentUiResult(baseline: number[], loaded: number[], options: ConcurrentOptions) {
  if (baseline.length !== options.iterations || loaded.length !== options.iterations) throw new Error('INVALID_CONCURRENT_BENCHMARK_SAMPLES');
  const metrics: Record<string, Distribution> = { baseline: summarizeSamples(baseline), loaded: summarizeSamples(loaded) };
  return { metrics, loadedP95BudgetMs: options.maxUiP95Ms, passed: metrics.loaded!.p95Ms <= options.maxUiP95Ms };
}
