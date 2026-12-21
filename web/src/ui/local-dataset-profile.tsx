import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from './button';
import { datasetFileFormat, isLocalDatasetProfile, type DatasetFormat, type LocalDatasetProfile } from './local-dataset-profile-validation';
import { readDatasetPreview, type DatasetPreview } from './local-dataset-preview';
import './local-dataset-profile.css';

export type LocalDatasetProfileProps = {
  scopeId: string | null;
  profile: ((file: File, format: DatasetFormat, signal: AbortSignal) => Promise<LocalDatasetProfile>) | null;
  disabled?: boolean;
};

export function LocalDatasetProfiler(props: LocalDatasetProfileProps) {
  return <DatasetForm key={JSON.stringify([props.scopeId, Boolean(props.disabled)])} {...props} />;
}

function DatasetForm({ scopeId, profile, disabled = false }: LocalDatasetProfileProps) {
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<LocalDatasetProfile | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [preview, setPreview] = useState<DatasetPreview | null>(null);
  const [checking, setChecking] = useState(false);
  const previewRequest = useRef(0);
  const operation = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const format = file ? datasetFileFormat(file) : null;
  const available = Boolean(scopeId && profile && !disabled);
  useEffect(() => {
    function release() { previewRequest.current++; operation.current?.abort(); operation.current = null; }
    function reset() {
      release(); setFile(null); setPreview(null); setChecking(false); setConsent(false);
      setBusy(false); setResult(null); setError(''); setStatus('');
      if (input.current) input.current.value = '';
    }
    function hidden() { if (document.visibilityState !== 'visible') reset(); }
    document.addEventListener('visibilitychange', hidden); window.addEventListener('pagehide', reset);
    return () => { document.removeEventListener('visibilitychange', hidden); window.removeEventListener('pagehide', reset); release(); };
  }, []);

  function cancel() {
    operation.current?.abort();
    operation.current = null;
    setBusy(false);
  }
  function select(next: File | undefined) {
    previewRequest.current++; setPreview(null); setChecking(false);
    cancel(); setResult(null); setConsent(false); setError(''); setStatus('');
    if (next && !datasetFileFormat(next)) {
      setFile(null);
      setError('Choose a CSV or TSV file between 1 byte and 2 MiB with a matching file type.');
      if (input.current) input.current.value = '';
      return;
    }
    setFile(next ?? null);
  }
  async function showPreview() {
    if (!file || !format || checking) return;
    const request = ++previewRequest.current;
    setChecking(true); setError('');
    try {
      const sample = await readDatasetPreview(file, format);
      if (request === previewRequest.current) setPreview(sample);
    } catch {
      if (request === previewRequest.current) { setConsent(false); setError('The local preview could not be read. Check the UTF-8 file and its delimiters.'); }
    } finally { if (request === previewRequest.current) setChecking(false); }
  }
  function clear() {
    select(undefined);
    if (input.current) input.current.value = '';
    setStatus('Dataset and profile cleared.');
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!available || !profile || !file || !format || !consent || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true); setConsent(false); setResult(null); setError(''); setStatus('Profiling the dataset locally…');
    try {
      const response = await profile(file, format, controller.signal);
      if (controller.signal.aborted || operation.current !== controller) return;
      if (!isLocalDatasetProfile(response, format)) throw new Error('INVALID_PROFILE');
      setResult(response); setStatus('Dataset profile ready.');
    } catch {
      if (!controller.signal.aborted && operation.current === controller) {
        setStatus(''); setError('The dataset could not be profiled. Check the file structure and local service, then try again.');
      }
    } finally {
      if (operation.current === controller) { operation.current = null; setBusy(false); }
    }
  }

  return <section className="local-dataset-profile" aria-labelledby={id + '-title'}>
    <h3 id={id + '-title'}>Profile a local dataset</h3>
    <p>Inspect column types, missing values and numeric summaries in a UTF-8 CSV or TSV file. Cell contents and formulas are never executed.</p>
    {!available && <p role="status">{!scopeId ? 'Select a project to profile a dataset.' : 'Local dataset profiling is unavailable.'}</p>}
    <form onSubmit={event => void submit(event)}>
      <fieldset disabled={!available || busy}>
        <legend>Dataset settings</legend>
        <label htmlFor={id + '-file'}>CSV or TSV file, up to 2 MiB</label>
        <input ref={input} id={id + '-file'} type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values"
          onChange={event => select(event.target.files?.[0])} aria-describedby={id + '-privacy'} />
        {file && <p>Selected: {file.name} ({format?.toUpperCase()})</p>}
        {file && !preview && <Button type="button" variant="outline" disabled={checking} onClick={() => void showPreview()}>
          {checking ? 'Reading local preview…' : 'Preview dataset locally'}</Button>}
        {preview && <div className="dataset-preview">
          <div className="dataset-table-scroll" tabIndex={0} role="region" aria-label="Local dataset sample">
            <table><caption>Local sample · up to 5 rows and 12 columns</caption>
              <thead><tr>{preview.headers.map((header, index) => <th key={index} scope="col">{header}</th>)}</tr></thead>
              <tbody>{preview.rows.map((row, index) => <tr key={index}>{row.map((cell, col) => <td key={col}>{cell || '—'}</td>)}</tr>)}</tbody>
            </table>
          </div>
          {(preview.moreRows || preview.limitedColumns) && <p>Only a portion of the file is shown.</p>}
          <Button type="button" variant="outline" onClick={() => setPreview(null)}>Hide local preview</Button>
        </div>}
        <p id={id + '-privacy'}>The selected file is sent to the local ECHA service only when you start profiling.</p>
        <label className="dataset-consent"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />
          I consent to send this file to the local profiling service.</label>
      </fieldset>
      <div className="dataset-actions">
        <Button type="submit" disabled={!available || !file || !format || !consent || busy}>Profile dataset</Button>
        {busy && <Button type="button" variant="outline" onClick={() => {
          cancel(); setStatus('Stopped waiting for the profile. The local service may still be processing.');
        }}>Cancel profiling</Button>}
        {(file || result) && !busy && <Button type="button" variant="outline" onClick={clear}>Clear dataset</Button>}
      </div>
    </form>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    {result && <div className="dataset-result">
      <h4>Column profile</h4>
      <p>{result.rows} data {result.rows === 1 ? 'row' : 'rows'} · {result.columns.length} {result.columns.length === 1 ? 'column' : 'columns'}</p>
      <div className="dataset-table-scroll" tabIndex={0} role="region" aria-label="Dataset column profile table">
        <table>
          <caption>Column statistics</caption>
          <thead><tr><th scope="col">Column</th><th scope="col">Type</th><th scope="col">Present</th><th scope="col">Missing</th>
            <th scope="col">Formula-like</th><th scope="col">Numeric summary</th></tr></thead>
          <tbody>{result.columns.map(column => <tr key={column.index}>
            <th scope="row">{column.name}</th><td>{column.type}</td><td>{column.present}</td><td>{column.missing}</td>
            <td>{column.formulaLike}</td><td>{column.numeric
              ? 'Count ' + column.numeric.count + ', min ' + column.numeric.min + ', max ' + column.numeric.max + ', mean ' + column.numeric.mean
              : '—'}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </div>}
  </section>;
}
