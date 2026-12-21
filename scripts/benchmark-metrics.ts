export type BenchmarkOptions = { iterations: number; warmup: number; rows: number; baseline?: string };
export type Distribution = { count: number; minMs: number; p50Ms: number; p95Ms: number; maxMs: number };

export function parseBenchmarkOptions(args: string[]): BenchmarkOptions {
  const result: BenchmarkOptions = { iterations: 50, warmup: 10, rows: 500 };
  const bounds = { '--iterations': ['iterations', 5, 500], '--warmup': ['warmup', 0, 100], '--rows': ['rows', 10, 5000] } as const;
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i]; const value = args[i + 1];
    if (!flag || !value || seen.has(flag)) throw new Error('INVALID_BENCHMARK_ARGUMENTS');
    seen.add(flag);
    if (flag === '--baseline') { result.baseline = value; continue; }
    if (!Object.hasOwn(bounds, flag) || !/^[0-9]+$/u.test(value)) throw new Error('INVALID_BENCHMARK_ARGUMENTS');
    const [key, min, max] = bounds[flag as keyof typeof bounds];
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < min || number > max) throw new Error('INVALID_BENCHMARK_ARGUMENTS');
    result[key] = number;
  }
  return result;
}

export function summarizeSamples(samples: readonly number[]): Distribution {
  if (!samples.length || samples.some(value => !Number.isFinite(value) || value < 0)) throw new Error('INVALID_BENCHMARK_SAMPLES');
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (fraction: number) => sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)]!;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return { count: sorted.length, minMs: round(sorted[0]!), p50Ms: round(percentile(0.5)),
    p95Ms: round(percentile(0.95)), maxMs: round(sorted[sorted.length - 1]!) };
}
