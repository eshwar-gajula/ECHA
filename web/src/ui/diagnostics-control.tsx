import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, type createApi, type DiagnosticSnapshot, type Task } from '../api';
import { Button } from './button';
import { createBrowserPerformanceMonitor, type BrowserPerformanceSample } from './browser-performance';
import { BrowserTimingCompare } from './browser-timing-compare';
import { DiagnosticTraces, downloadDiagnosticJson } from './diagnostic-traces';
import { DiagnosticTask } from './diagnostic-task';
import { InferenceAdmissionStatus } from './inference-admission-status';

const diagnosticsKey = ['system', 'diagnostics'] as const;

export function downloadDiagnostics(snapshot: DiagnosticSnapshot): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url; link.download = 'echa-diagnostics.json'; link.hidden = true;
  document.body.appendChild(link);
  try { link.click(); } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30_000); }
}

export function DiagnosticsControl({ client, projectId, tasks }: { client: ReturnType<typeof createApi> | null; projectId: string | null; tasks: Task[] }) {
  const cache = useQueryClient();
  const [notice, setNotice] = useState('');
  const monitor = useRef<ReturnType<typeof createBrowserPerformanceMonitor> | null>(null);
  const [sampling, setSampling] = useState(false);
  const [browserSample, setBrowserSample] = useState<BrowserPerformanceSample | null>(null);
  useEffect(() => () => { monitor.current?.stop(); monitor.current = null; }, []);
  function toggleSampling() {
    if (monitor.current) {
      setBrowserSample(monitor.current.snapshot());
      monitor.current.stop(); monitor.current = null; setSampling(false);
    } else {
      monitor.current = createBrowserPerformanceMonitor(); setBrowserSample(null); setSampling(true);
    }
  }
  const query = useQuery({ queryKey: diagnosticsKey, enabled: Boolean(client),
    queryFn: ({ signal }) => {
      if (!client) throw new Error('ECHA_CLIENT_NOT_READY');
      return client.diagnostics(signal);
    }
  });
  const change = useMutation({
    mutationFn: (action: 'enable' | 'disable' | 'clear') => {
      if (!client) throw new Error('ECHA_CLIENT_NOT_READY');
      return action === 'clear' ? client.clearDiagnostics() : client.setDiagnostics(action === 'enable');
    },
    onMutate: async () => { setNotice(''); await cache.cancelQueries({ queryKey: diagnosticsKey, exact: true }); },
    onSuccess: (snapshot, action) => {
      cache.setQueryData(diagnosticsKey, snapshot);
      setNotice(action === 'clear' ? 'Diagnostic events cleared.' : snapshot.enabled ? 'Local diagnostics enabled.' : 'Local diagnostics disabled.');
    },
    onError: problem => setNotice(problem instanceof ApiError && problem.status === 401
      ? 'Your local ECHA session expired. Reconnect to continue.' : 'Could not update diagnostics. Try again.')
  });
  const snapshot = query.data;
  return <section className="inspector-section" aria-labelledby="diagnostics-heading">
    <h3 id="diagnostics-heading">Local diagnostics</h3>
    <InferenceAdmissionStatus client={client} />
    <p className="help-text">Optional performance metadata stays in the local service’s bounded memory buffer. Collection is off by default. Exports may contain timing, token counts and process resource measurements.</p>
    {query.isLoading && client && <p role="status">Loading diagnostics…</p>}
    {query.isError && <div role="alert">Could not load diagnostics. <Button variant="outline" onClick={() => void query.refetch()}>Retry</Button></div>}
    {snapshot && <>
      <p role="status">Collection {snapshot.enabled ? 'on' : 'off'} · {snapshot.events.length} of {snapshot.capacity} events · {snapshot.dropped} dropped</p>
      {snapshot.processResources && <section aria-labelledby="diagnostic-resources-heading">
        <h4 id="diagnostic-resources-heading">Local service resources</h4>
        <p className="help-text">Process-wide measurements since collection was enabled or cleared. Other concurrent work contributes to these values.</p>
        <dl><dt>Elapsed</dt><dd>{snapshot.processResources.elapsedMs} ms</dd>
          <dt>CPU time</dt><dd>{snapshot.processResources.cpuUserMs + snapshot.processResources.cpuSystemMs} ms</dd>
          <dt>Resident memory</dt><dd>{(snapshot.processResources.rssBytes / 1048576).toFixed(1)} MiB</dd>
          <dt>Heap used</dt><dd>{(snapshot.processResources.heapUsedBytes / 1048576).toFixed(1)} MiB</dd>
          <dt>External memory</dt><dd>{(snapshot.processResources.externalBytes / 1048576).toFixed(1)} MiB</dd>
          <dt>Event loop utilization</dt><dd>{(snapshot.processResources.eventLoopUtilization * 100).toFixed(1)}%</dd></dl>
      </section>}
      {snapshot.statistics.length > 0 && <div aria-label="Retained diagnostic statistics">
        <p className="help-text">Latency and outcomes describe the events currently retained in memory.</p>
        <ul>{snapshot.statistics.map(stat => <li key={stat.operation}>
          <strong>{stat.operation}</strong> · {stat.count} events · p50 {stat.latencyMs.p50} ms · p95 {stat.latencyMs.p95} ms
          {' '}· {stat.outcomes.failed + stat.outcomes.timeout} failed or timed out
        </li>)}</ul>
      </div>}
      <div className="knowledge-actions">
        <Button variant="outline" disabled={change.isPending} onClick={() => change.mutate(snapshot.enabled ? 'disable' : 'enable')}>
          {snapshot.enabled ? 'Disable collection' : 'Enable local collection'}
        </Button>
        <Button variant="outline" disabled={change.isPending || snapshot.events.length === 0} onClick={() => change.mutate('clear')}>Clear events</Button>
        <Button variant="outline" disabled={change.isPending || snapshot.events.length === 0} onClick={async () => {
          try {
            const result = await query.refetch();
            if (result.isError || !result.data) throw new Error('DIAGNOSTICS_UNAVAILABLE');
            downloadDiagnostics(result.data); setNotice('Local diagnostics download started.');
          } catch { setNotice('Could not download diagnostics. Try again.'); }
        }}>Download JSON</Button>
        <Button variant="outline" disabled={change.isPending || !snapshot.enabled || snapshot.events.length === 0} onClick={async () => {
          try {
            if (!client) throw new Error('DIAGNOSTICS_UNAVAILABLE');
            const data = await client.diagnosticsOtlp();
            downloadDiagnosticJson(data, 'echa-diagnostics-otlp.json');
            setNotice('OpenTelemetry JSON download started. No data was sent to a remote service.');
          } catch { setNotice('Could not export OpenTelemetry JSON. Try again.'); }
        }}>Download OpenTelemetry JSON</Button>
      </div>
      <Button variant="ghost" disabled={change.isPending || query.isFetching} onClick={() => void query.refetch()}>Refresh diagnostics</Button>
      <DiagnosticTraces client={client} snapshot={snapshot} />
      {snapshot.enabled && projectId && <DiagnosticTask key={projectId} client={client} projectId={projectId} tasks={tasks} />}
    </>}
    {notice && <p role="status">{notice}</p>}
    <div className="knowledge-actions">
      <Button variant="outline" onClick={toggleSampling}>{sampling ? 'Stop browser timing sample' : 'Start browser timing sample'}</Button>
    </div>
    <p className="help-text">Event and long-task timing is collected while the sample runs. Navigation timing describes this page load. The sample contains timing values only.</p>
    {sampling && <p role="status">Browser timing sample is running.</p>}
    {browserSample && <div role="status">
      <p>Sample duration {browserSample.sampleDurationMs} ms · navigation load {browserSample.navigation.loadMs ?? 'unavailable'} ms · {browserSample.interactions.count} event timings</p>
      <p>Event p50 {browserSample.interactions.p50Ms ?? 'unavailable'} ms · p95 {browserSample.interactions.p95Ms ?? 'unavailable'} ms</p>
      <p>Long tasks {browserSample.supported.longTasks ? browserSample.longTasks.count : 'unavailable'}</p>
      <Button variant="outline" onClick={() => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(browserSample, null, 2)], { type: 'application/json' }));
        const link = document.createElement('a'); link.href = url; link.download = 'echa-browser-timing.json';
        document.body.appendChild(link);
        try { link.click(); } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30_000); }
      }}>Download browser timing JSON</Button>
    </div>}
    <BrowserTimingCompare current={browserSample} />
  </section>;
}
