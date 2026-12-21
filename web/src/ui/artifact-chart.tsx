import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from './button';
import { ArtifactChartData } from './artifact-accessible-data';
import { initialArtifactChartDraft, validateArtifactChart, type ArtifactChartDraft, type ArtifactChartInput } from './artifact-chart-validation';
import './artifact-chart.css';

export type ArtifactChartProps = {
  projectId: string | null;
  onExport: ((projectId: string, chart: ArtifactChartInput, signal: AbortSignal) => Promise<Blob>) | null;
  onExportPng?: ((projectId: string, chart: ArtifactChartInput, signal: AbortSignal) => Promise<Blob>) | null;
  onSave?: ((projectId: string, chart: ArtifactChartInput, signal: AbortSignal) => Promise<void>) | null;
};

export function ArtifactChart(props: ArtifactChartProps) {
  return <ChartForm key={props.projectId ?? 'no-project'} {...props} />;
}

function ChartForm({ projectId, onExport, onExportPng, onSave }: ArtifactChartProps) {
  const [draft, setDraft] = useState<ArtifactChartDraft>(initialArtifactChartDraft);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const operation = useRef<AbortController | null>(null);
  const url = useRef<string | null>(null);
  const validation = validateArtifactChart(draft);
  function discard() {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null; setPreview(null);
  }
  useEffect(() => () => {
    operation.current?.abort(); operation.current = null;
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null;
  }, []);
  function update(next: ArtifactChartDraft) {
    setDraft(next); setStatus(''); setError(''); discard();
  }
  function category(index: number, value: string) {
    update({ ...draft, labels: draft.labels.map((label, i) => i === index ? value : label) });
  }
  function seriesName(index: number, name: string) {
    update({ ...draft, series: draft.series.map((series, i) => i === index ? { ...series, name } : series) });
  }
  function value(seriesIndex: number, labelIndex: number, amount: string) {
    update({ ...draft, series: draft.series.map((series, i) => i === seriesIndex
      ? { ...series, values: series.values.map((v, j) => j === labelIndex ? amount : v) } : series) });
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSubmitted(true);
    if (!projectId || !onExport || !validation.input || operation.current) return;
    const controller = new AbortController(); operation.current = controller;
    setBusy(true); setError(''); setStatus('Rendering chart…'); discard();
    try {
      const blob = await onExport(projectId, validation.input, controller.signal);
      if (controller.signal.aborted || operation.current !== controller) return;
      if (blob.type.split(';')[0]?.trim().toLowerCase() !== 'image/svg+xml' || !blob.size || blob.size > 1_000_000) throw new Error('INVALID_CHART');
      const objectUrl = URL.createObjectURL(blob); url.current = objectUrl; setPreview(objectUrl);
      setStatus('Chart ready. Download the SVG to keep a copy.');
    } catch {
      if (!controller.signal.aborted && operation.current === controller) { setStatus(''); setError('Chart rendering failed. Please try again.'); }
    } finally { if (operation.current === controller) { operation.current = null; setBusy(false); } }
  }
  function cancel() {
    operation.current?.abort(); operation.current = null;
    setBusy(false); setStatus('Stopped waiting for the chart.');
  }
  async function downloadPng() {
    if (!projectId || !onExportPng || !validation.input || operation.current) return;
    const controller = new AbortController(); operation.current = controller;
    setBusy(true); setError(''); setStatus('Preparing chart PNG…');
    try {
      const blob = await onExportPng(projectId, validation.input, controller.signal);
      if (controller.signal.aborted || operation.current !== controller) return;
      if (blob.type !== 'image/png' || !blob.size || blob.size > 4 * 1024 * 1024) throw new Error('INVALID_PNG');
      const downloadUrl = URL.createObjectURL(blob);
      const link = document.createElement('a'); link.href = downloadUrl; link.download = 'echa-chart.png'; link.click();
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      setStatus('Chart PNG downloaded.');
    } catch {
      if (!controller.signal.aborted && operation.current === controller) { setStatus(''); setError('Chart PNG export failed. Please try again.'); }
    } finally { if (operation.current === controller) { operation.current = null; setBusy(false); } }
  }

  async function saveToProject() {
    if (!projectId || !onSave || !validation.input || operation.current) return;
    const controller = new AbortController(); operation.current = controller;
    setBusy(true); setError(''); setStatus('Saving chart data to the project…');
    try {
      await onSave(projectId, validation.input, controller.signal);
      if (!controller.signal.aborted && operation.current === controller) setStatus('Chart data saved to the project artifact library.');
    } catch {
      if (!controller.signal.aborted && operation.current === controller) { setStatus(''); setError('Could not confirm the chart save. Try again.'); }
    } finally { if (operation.current === controller) { operation.current = null; setBusy(false); } }
  }
  return <section className="artifact-chart" aria-label="Chart authoring">
    <h2>Create a chart</h2><p>Enter your own data to render a downloadable SVG chart.</p>
    {(!projectId || !onExport) && <p role="status">Select a connected project to render charts.</p>}
    <form onSubmit={event => void submit(event)} noValidate>
      <fieldset disabled={!projectId || !onExport || busy}>
        <legend>Chart settings</legend>
        <label>Chart title<input value={draft.title} maxLength={80} onChange={event => update({ ...draft, title: event.target.value })} /></label>
        <label>Chart type<select value={draft.type} onChange={event => update({ ...draft, type: event.target.value as 'bar' | 'line' })}>
          <option value="bar">Bar</option><option value="line">Line</option></select></label>
        <fieldset><legend>Categories</legend>
          {draft.labels.map((label, index) => <div className="artifact-chart-row" key={index}>
            <label>Category {index + 1}<input value={label} maxLength={80} onChange={event => category(index, event.target.value)} /></label>
            <Button variant="outline" size="sm" disabled={draft.labels.length <= 1} onClick={() => update({ ...draft,
              labels: draft.labels.filter((_, i) => i !== index), series: draft.series.map(s => ({ ...s, values: s.values.filter((_, i) => i !== index) })) })} aria-label={`Remove category ${index + 1}`}>Remove</Button>
          </div>)}
          <Button variant="outline" disabled={draft.labels.length >= 24} onClick={() => update({ ...draft, labels: [...draft.labels, ''],
            series: draft.series.map(s => ({ ...s, values: [...s.values, ''] })) })}>Add category</Button>
        </fieldset>
        {draft.series.map((series, index) => <fieldset key={index}><legend>Series {index + 1}</legend>
          <label>Series name<input value={series.name} maxLength={80} onChange={event => seriesName(index, event.target.value)} /></label>
          {series.values.map((amount, labelIndex) => <label key={labelIndex}>{draft.labels[labelIndex] || `Category ${labelIndex + 1}`} value
            <input type="number" step="any" min="-1000000000" max="1000000000" value={amount} onChange={event => value(index, labelIndex, event.target.value)} /></label>)}
          <Button variant="outline" disabled={draft.series.length <= 1} onClick={() => update({ ...draft, series: draft.series.filter((_, i) => i !== index) })} aria-label={`Remove series ${index + 1}`}>Remove series</Button>
        </fieldset>)}
        <Button variant="outline" disabled={draft.series.length >= 4} onClick={() => update({ ...draft,
          series: [...draft.series, { name: '', values: draft.labels.map(() => '') }] })}>Add series</Button>
      </fieldset>
      <Button type="submit" disabled={!projectId || !onExport || busy}>Render chart</Button>
      {busy && <Button variant="outline" onClick={cancel}>Cancel rendering</Button>}
    </form>
    {submitted && validation.error && <p role="alert">{validation.error}</p>}
    {error && <p role="alert">{error}</p>}{status && <p role="status">{status}</p>}
    {preview && <div className="artifact-chart-preview">
      <img src={preview} alt={`Chart: ${draft.title}`} onError={() => { discard(); setStatus(''); setError('The chart preview could not be displayed.'); }} />
      <a href={preview} download="echa-chart.svg">Download SVG</a>
      {onSave && <Button variant="outline" disabled={busy} onClick={() => void saveToProject()}>Save chart to project</Button>}
      {onExportPng && <Button variant="outline" disabled={busy} onClick={() => void downloadPng()}>Download PNG</Button>}
      <Button variant="outline" onClick={() => { discard(); setStatus('Chart discarded.'); }}>Discard chart</Button>
      {validation.input && <ArtifactChartData chart={validation.input} />}
    </div>}
  </section>;
}
