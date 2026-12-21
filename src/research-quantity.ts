/** Canonical quantities for comparing explicit values in saved research passages.
 * The canonical units are milliseconds, bytes, percent and USD. */
export type ResearchQuantity = { unit: string; value: string };

const units = new Map<string, { unit: string; factor: bigint }>([
  ['', { unit: '', factor: 1n }],
  ['ms', { unit: 'ms', factor: 1n }], ['millisecond', { unit: 'ms', factor: 1n }], ['milliseconds', { unit: 'ms', factor: 1n }],
  ['s', { unit: 'ms', factor: 1000n }], ['second', { unit: 'ms', factor: 1000n }], ['seconds', { unit: 'ms', factor: 1000n }],
  ['byte', { unit: 'bytes', factor: 1n }], ['bytes', { unit: 'bytes', factor: 1n }],
  ['KB', { unit: 'bytes', factor: 1000n }], ['MB', { unit: 'bytes', factor: 1_000_000n }], ['GB', { unit: 'bytes', factor: 1_000_000_000n }],
  ['KiB', { unit: 'bytes', factor: 1024n }], ['MiB', { unit: 'bytes', factor: 1_048_576n }], ['GiB', { unit: 'bytes', factor: 1_073_741_824n }],
  ['%', { unit: '%', factor: 1n }], ['percent', { unit: '%', factor: 1n }], ['USD', { unit: 'USD', factor: 1n }]
]);

/** Decimal arithmetic stays exact. Case-sensitive byte abbreviations prevent
 * interpreting bits as bytes. Unknown units and out-of-bound numbers are skipped. */
export function normalizeResearchQuantity(value: string, unit: string): ResearchQuantity | null {
  if (typeof value !== 'string' || typeof unit !== 'string' || !/^-?\d{1,9}(?:\.\d{1,6})?$/u.test(value) || unit.length > 16) return null;
  const token = unit.trim();
  const key = /^(?:milliseconds?|seconds?|bytes?|percent|ms|s)$/iu.test(token) ? token.toLowerCase() : token;
  const definition = units.get(key);
  if (!definition) return null;
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const scale = 10n ** BigInt(fraction.length);
  const scaled = (BigInt(whole!) * scale + BigInt(fraction || '0')) * definition.factor;
  const integer = scaled / scale, remainder = scaled % scale;
  const decimals = fraction.length ? remainder.toString().padStart(fraction.length, '0').replace(/0+$/u, '') : '';
  return { unit: definition.unit, value: `${negative && scaled !== 0n ? '-' : ''}${integer}${decimals ? `.${decimals}` : ''}` };
}
