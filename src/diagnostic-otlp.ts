import { createHash } from 'node:crypto';
import { diagnosticOperations, type DiagnosticSnapshot } from './local-diagnostics.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const outcomes = new Set(['ok', 'failed', 'cancelled', 'timeout', 'blocked']);
const spanHex = (value: string) => {
  const hex = createHash('sha256').update('echa-otel-span-v1:' + value).digest('hex').slice(0, 16);
  if (hex === '0000000000000000') throw new Error('INVALID_DIAGNOSTIC_EVENT');
  return hex;
};
const nanos = (ms: number) => (BigInt(ms) * 1_000_000n).toString();

/** Convert the bounded, allowlisted local buffer to OTLP/JSON trace data.
 * No user text, identifiers, environment variables or host details are exported. */
export function diagnosticOtlp(snapshot: DiagnosticSnapshot) {
  if (!snapshot.enabled || snapshot.events.length > 4096) throw new Error('DIAGNOSTICS_UNAVAILABLE');
  const seen = new Set<string>();
  const spans = snapshot.events.map((event, index) => {
    if (!uuid.test(event.traceId) || (event.spanId !== undefined && !uuid.test(event.spanId)) ||
        (event.parentSpanId !== undefined && !uuid.test(event.parentSpanId)) ||
        !(diagnosticOperations as readonly string[]).includes(event.operation) || !outcomes.has(event.outcome) ||
        !Number.isSafeInteger(event.durationMs) || event.durationMs < 0 || event.durationMs > 86_400_000) {
      throw new Error('INVALID_DIAGNOSTIC_EVENT');
    }
    const timestamp = event.startedAt ?? event.timestamp;
    const parsed = Date.parse(timestamp);
    if (!Number.isSafeInteger(parsed) || parsed < 0 || new Date(parsed).toISOString() !== timestamp) throw new Error('INVALID_DIAGNOSTIC_EVENT');
    const start = event.startedAt ? parsed : parsed - event.durationMs;
    const end = start + event.durationMs;
    if (start < 0 || !Number.isSafeInteger(end)) throw new Error('INVALID_DIAGNOSTIC_EVENT');
    const traceId = event.traceId.replaceAll('-', '');
    const spanId = spanHex(event.spanId ?? JSON.stringify([event.traceId, index, event.timestamp]));
    const key = traceId + spanId;
    if (seen.has(key)) throw new Error('INVALID_DIAGNOSTIC_EVENT');
    seen.add(key);
    const attributes: Array<{ key: string; value: { stringValue: string } | { intValue: string } }> =
      [{ key: 'echa.outcome', value: { stringValue: event.outcome } }];
    for (const [name, value] of [['input', event.inputTokens], ['output', event.outputTokens]] as const) {
      if (value !== undefined) {
        if (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000_000) throw new Error('INVALID_DIAGNOSTIC_EVENT');
        attributes.push({ key: `gen_ai.usage.${name}_tokens`, value: { intValue: String(value) } });
      }
    }
    return { traceId, spanId, ...(event.parentSpanId ? { parentSpanId: spanHex(event.parentSpanId) } : {}),
      name: event.operation, kind: 1, startTimeUnixNano: nanos(start), endTimeUnixNano: nanos(end), attributes,
      status: { code: event.outcome === 'failed' || event.outcome === 'timeout' ? 2 : event.outcome === 'ok' ? 1 : 0 } };
  });
  return { resourceSpans: [{ resource: { attributes: [{ key: 'service.name', value: { stringValue: 'echa-local' } }] },
    scopeSpans: [{ scope: { name: 'echa.local-diagnostics', version: '1' }, spans }] }] };
}
