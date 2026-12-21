/** Bounded, deterministic computation over explicitly supplied numbers. */
export type RemoteCapability = 'text-summary' | 'numeric-stats';
export const isRemoteCapability = (value: unknown): value is RemoteCapability => value === 'text-summary' || value === 'numeric-stats';

export function parseRemoteNumbers(input: string): number[] | null {
  if (typeof input !== 'string' || input.length > 20_000) return null;
  let values: unknown;
  try { values = JSON.parse(input); } catch { return null; }
  if (!Array.isArray(values) || values.length < 1 || values.length > 1000 ||
      values.some(value => typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e12)) return null;
  return values as number[];
}

export function computeRemoteNumericStats(input: string): string {
  const values = parseRemoteNumbers(input);
  if (!values) throw new Error('INVALID_REMOTE_NUMBERS');
  let min = values[0]!, max = min, mean = 0, m2 = 0;
  for (let i = 0; i < values.length; i++) {
    const value = values[i]!;
    min = Math.min(min, value); max = Math.max(max, value);
    const delta = value - mean; mean += delta / (i + 1); m2 += delta * (value - mean);
  }
  return JSON.stringify({ count: values.length, min, max, mean, variance: Math.max(0, m2 / values.length) });
}

export function validRemoteNumericResult(input: string, result: string): boolean {
  // Deterministic outputs can be verified exactly, preventing fabricated results.
  try { return computeRemoteNumericStats(input) === result; } catch { return false; }
}
