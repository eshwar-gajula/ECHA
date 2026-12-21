import { useEffect, useRef, useState } from 'react';
import type { createApi, WorkspaceValidation } from '../api';

type LintClient = Pick<ReturnType<typeof createApi>, 'lintWorkspace'>;

/** Only display a bounded lint report with the expected response shape. */
export function isWorkspaceLintReport(value: unknown): value is WorkspaceValidation {
  if (!value || typeof value !== 'object') return false;
  const report = value as Partial<WorkspaceValidation>;
  return report.mode === 'bounded-typescript' && Number.isSafeInteger(report.filesChecked) && report.filesChecked! >= 0 &&
    Number.isFinite(report.durationMs) && report.durationMs! >= 0 && typeof report.truncated === 'boolean' &&
    typeof report.sourceFingerprint === 'string' && /^[a-f0-9]{64}$/u.test(report.sourceFingerprint) &&
    Array.isArray(report.diagnostics) && report.diagnostics.length <= 500 && report.diagnostics.every(item =>
      item && typeof item === 'object' && (item.path === null || (typeof item.path === 'string' && item.path.length > 0 && item.path.length <= 512 &&
        !item.path.startsWith('/') && !/[\\:\u0000-\u001f\u007f]/u.test(item.path) && !item.path.split('/').some(part => !part || part === '.' || part === '..'))) &&
      (item.line === null || (Number.isSafeInteger(item.line) && item.line > 0)) &&
      (item.column === null || (Number.isSafeInteger(item.column) && item.column > 0)) && Number.isSafeInteger(item.code) &&
      typeof item.message === 'string' && item.message.length <= 4096 && ['error', 'warning', 'other'].includes(item.severity));
}

export function WorkspaceLintPanel({ client, projectId, taskId, describeError, onRefreshEvidence, onOpenLocation }: {
  client: LintClient; projectId: string; taskId: string; describeError: (error: unknown) => string;
  onRefreshEvidence: () => void; onOpenLocation: (path: string, line: number | null, column: number | null) => void;
}) {
  const pending = useRef<AbortController | null>(null);
  const [state, setState] = useState<'idle' | 'running' | 'cancelled' | 'error' | 'done'>('idle');
  const [report, setReport] = useState<WorkspaceValidation | null>(null);
  const [error, setError] = useState('');
  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, [projectId, taskId]);
  useEffect(() => { setState('idle'); setReport(null); setError(''); }, [projectId, taskId]);

  async function run() {
    if (pending.current) return;
    const controller = new AbortController(); pending.current = controller;
    setState('running'); setReport(null); setError('');
    try {
      const result = await client.lintWorkspace(projectId, taskId, controller.signal);
      if (controller.signal.aborted) return;
      if (!isWorkspaceLintReport(result)) throw new Error('Invalid lint report');
      setReport(result); setState('done'); onRefreshEvidence();
    } catch (problem) {
      if (!controller.signal.aborted) { setError(describeError(problem)); setState('error'); }
    } finally { if (pending.current === controller) pending.current = null; }
  }
  function cancel() {
    pending.current?.abort(); pending.current = null; setState('cancelled');
  }
  return <section className="developer-validation" aria-label="Workspace source lint" aria-busy={state === 'running'}>
    <div><strong>TypeScript lint</strong><p>Checks saved sources for bounded lint rules. Project scripts and configuration are not executed.</p></div>
    <button type="button" disabled={state === 'running'} onClick={() => void run()}>{state === 'running' ? 'Linting sources…' : 'Lint saved sources'}</button>
    {state === 'running' && <button type="button" onClick={cancel}>Cancel lint</button>}
    {state === 'cancelled' && <p role="status">Lint cancelled.</p>}
    {state === 'error' && <p role="alert">{error}</p>}
    {report && <div>
      <p role="status">{report.filesChecked} files checked · {report.diagnostics.length} lint diagnostics · {report.durationMs} ms
        {report.truncated ? ' · coverage is incomplete' : ''}</p>
      {report.diagnostics.length > 0 && <ul aria-label="Lint diagnostics">{report.diagnostics.map((item, index) => <li key={index}>
        {item.path ? <button type="button" onClick={() => onOpenLocation(item.path!, item.line, item.column)}>
          {item.path}{item.line ? ':' + item.line + ':' + (item.column ?? 1) : ''}</button> : 'Project'}
        {' · '}{item.severity} · Rule {item.code} · {item.message}
      </li>)}</ul>}
      <details><summary>Lint source fingerprint</summary><code>{report.sourceFingerprint}</code></details>
    </div>}
  </section>;
}
