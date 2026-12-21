import { isSensitiveCredentialField, redactSecrets } from './secret-redaction.js';
import { scanSecretText } from './secret-leak-scan.js';

const MAX_EVENT_BYTES = 8 * 1024 * 1024;
const MAX_DEPTH = 64;
const MAX_NODES = 100_000;

/** Sanitize a JSON event before persistence and verify that recognized credential patterns are absent. */
export function serializeSafeTelemetry(payload: unknown): string {
  // Check structure during serialization so deeply nested or oversized inputs do
  // not reach an unbounded JSON.stringify traversal before the guard runs.
  const ancestors: object[] = [];
  let visited = 0, bytes = 0;
  let source: string | undefined;
  try {
    source = JSON.stringify(payload, function (this: object, key: string, value: unknown) {
      while (ancestors.length && ancestors.at(-1) !== this) ancestors.pop();
      if (++visited > MAX_NODES || ancestors.length > MAX_DEPTH) throw new Error();
      bytes += Buffer.byteLength(key, 'utf8') + (typeof value === 'string' ? Buffer.byteLength(value, 'utf8') : 0);
      if (bytes > MAX_EVENT_BYTES) throw new Error();
      if (value && typeof value === 'object') ancestors.push(value);
      return value;
    });
  } catch { throw new Error('TELEMETRY_PAYLOAD_LIMIT'); }
  if (typeof source !== 'string' || Buffer.byteLength(source, 'utf8') > MAX_EVENT_BYTES) throw new Error('TELEMETRY_PAYLOAD_LIMIT');
  let nodes = 0;
  function sanitize(value: unknown, depth: number): unknown {
    if (++nodes > MAX_NODES || depth > MAX_DEPTH) throw new Error('TELEMETRY_PAYLOAD_LIMIT');
    if (typeof value === 'string') return redactSecrets(value);
    if (Array.isArray(value)) return value.map(item => sanitize(item, depth + 1));
    if (value && typeof value === 'object') {
      const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
      for (const [key, item] of Object.entries(value)) {
        const safeKey = redactSecrets(key);
        if (Object.hasOwn(result, safeKey)) throw new Error('TELEMETRY_KEY_COLLISION');
        result[safeKey] = isSensitiveCredentialField(key) ? '[REDACTED]' : sanitize(item, depth + 1);
      }
      return result;
    }
    return value;
  }
  const safe = JSON.stringify(sanitize(JSON.parse(source) as unknown, 0));
  if (Buffer.byteLength(safe, 'utf8') > MAX_EVENT_BYTES || scanSecretText(safe, { maxFileBytes: MAX_EVENT_BYTES }).length) {
    throw new Error('TELEMETRY_SECRET_CHECK_FAILED');
  }
  return safe;
}
