import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ApiError, type createApi, type DiagnosticSnapshot } from '../api';
import { Button } from './button';
import { DiagnosticSpanEvents } from './diagnostic-span-events';

export function downloadDiagnosticJson(data: unknown, filename: string): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url; link.download = filename; link.hidden = true;
  document.body.appendChild(link);
  try { link.click(); } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30_000); }
}

/** Trace details are fetched on demand from the local service. */
export function DiagnosticTraces({ client, snapshot }: { client: ReturnType<typeof createApi> | null; snapshot: DiagnosticSnapshot }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const grouped = new Map<string, DiagnosticSnapshot['events']>();
  for (const event of snapshot.events) {
    const events = grouped.get(event.traceId) ?? [];
    events.push(event); grouped.set(event.traceId, events);
  }
  const traces = [...grouped.keys()].reverse().slice(0, 100);
  const active = selected && traces.includes(selected) ? selected : null;
  const query = useQuery({ queryKey: ['system', 'diagnostic-trace', active], enabled: !!client && !!active && snapshot.enabled,
    queryFn: async ({ signal }) => {
      if (!client || !active) throw new Error('ECHA_CLIENT_NOT_READY');
      const trace = await client.diagnosticTrace(active, signal);
      if (trace.traceId !== active || trace.schemaVersion !== 1) throw new Error('INVALID_DIAGNOSTIC_TRACE');
      return trace;
    }, staleTime: 0, gcTime: 0, retry: false });
  if (!snapshot.enabled || !traces.length) return null;
  return <section aria-labelledby="diagnostic-traces-heading">
    <h4 id="diagnostic-traces-heading">Retained traces</h4>
    <p className="help-text">Inspect local timing events for one request. Exports include operation names, outcomes, timing and optional token counts.</p>
    {grouped.size > 100 && <p className="help-text">Showing the 100 most recently observed traces.</p>}
    <ul aria-label="Retained traces">{traces.map(id => {
      const events = grouped.get(id)!;
      const latest = events[events.length - 1]!;
      return <li key={id}><Button variant="outline" aria-expanded={active === id} aria-controls="diagnostic-trace-details"
        onClick={() => { setSelected(active === id ? null : id); setNotice(''); }}>
        Trace <span style={{ overflowWrap: 'anywhere' }}>{id}</span> · {latest.operation} · {events.length} events · {latest.timestamp}
      </Button></li>;
    })}</ul>
    <div id="diagnostic-trace-details" aria-label="Selected trace" hidden={!active}>
      {active && <>
      <p>Trace {active}</p>
      {query.isLoading && <p role="status">Loading trace…</p>}
      {query.isError && <div role="alert">{query.error instanceof ApiError && query.error.status === 404
        ? 'This trace is no longer retained. Refresh diagnostics to see available traces.' : 'Could not load this trace.'}
        {' '}<Button variant="outline" onClick={() => void query.refetch()}>Retry trace</Button></div>}
      {query.data && !query.isError && <>
        {query.data.possiblyIncomplete && <p role="status">Some events may have been dropped from the local buffer.</p>}
        <DiagnosticSpanEvents events={query.data.events.filter(event => event.traceId === active)} label="Trace events" />
        <Button variant="outline" disabled={!client || query.isFetching} onClick={async () => {
          try {
            const result = await query.refetch();
            if (result.isError || !result.data || result.data.traceId !== active) throw new Error('TRACE_UNAVAILABLE');
            downloadDiagnosticJson(result.data, `echa-trace-${active}.json`); setNotice('Trace download started.');
          } catch { setNotice('Could not download this trace. It may no longer be retained.'); }
        }}>Download trace JSON</Button>
      </>}
      </>}
    </div>
    {notice && <p role="status">{notice}</p>}
  </section>;
}
