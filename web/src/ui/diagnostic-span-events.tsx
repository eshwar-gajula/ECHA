import { useId, useRef } from 'react';
import type { DiagnosticSnapshot } from '../api';

type Event = DiagnosticSnapshot['events'][number];

/** Render retained spans without assuming that every parent is still in the buffer. */
export function DiagnosticSpanEvents({ events, label, showTrace = false }: {
  events: readonly Event[]; label: string; showTrace?: boolean;
}) {
  const prefix = useId();
  const entries = useRef(new Map<number, HTMLLIElement>());
  const ordered = [...events].sort((a, b) => (a.startedAt ?? a.timestamp).localeCompare(b.startedAt ?? b.timestamp));
  // A parent is navigable only when exactly one matching span exists in the same trace.
  const spans = new Map<string, number | null>();
  const spanKey = (traceId: string, spanId: string) => JSON.stringify([traceId, spanId]);
  ordered.forEach((event, index) => {
    if (!event.spanId) return;
    const key = spanKey(event.traceId, event.spanId);
    spans.set(key, spans.has(key) ? null : index);
  });
  return <ol className="diagnostic-span-events" aria-label={label}>{ordered.map((event, index) => {
    const parent = event.parentSpanId ? spans.get(spanKey(event.traceId, event.parentSpanId)) : undefined;
    const canNavigate = typeof parent === 'number' && parent !== index;
    return <li className="rounded-md px-2 py-1 focus:outline-2 focus:outline-offset-1 focus:outline-ring" key={`${prefix}-${index}`} tabIndex={-1} ref={node => {
      if (node) entries.current.set(index, node); else entries.current.delete(index);
    }}>
      {event.operation} · {event.outcome} · {event.durationMs} ms · {event.timestamp}
      {showTrace && <small> · Trace <code style={{ overflowWrap: 'anywhere' }}>{event.traceId}</code></small>}
      {event.spanId && <small> · Span <code style={{ overflowWrap: 'anywhere' }}>{event.spanId}</code></small>}
      {event.parentSpanId && <small> · Parent <code style={{ overflowWrap: 'anywhere' }}>{event.parentSpanId}</code>
        {canNavigate ? <> {' '}<button type="button" className="cursor-pointer underline underline-offset-2 hover:decoration-2" onClick={() => entries.current.get(parent)?.focus()}
          aria-label={`Go to parent span ${event.parentSpanId}`}>Go to parent</button></>
          : <> · {parent === null || parent === index ? 'Parent cannot be uniquely identified' : 'Parent not retained'}</>}
      </small>}
      {event.startedAt && <small> · Started {event.startedAt}</small>}
      {event.inputTokens !== undefined && ` · ${event.inputTokens} input tokens`}
      {event.outputTokens !== undefined && ` · ${event.outputTokens} output tokens`}
    </li>;
  })}</ol>;
}
