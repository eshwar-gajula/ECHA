import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { createApi, SavedResearchReportMetadata } from '../api';
import { Button } from './button';

/** Local-only data management. Report content and export remain unavailable. */
export function ResearchReportManagement({ client, projectId }: { client: ReturnType<typeof createApi> | null; projectId: string }) {
  const [reports, setReports] = useState<SavedResearchReportMetadata[] | null>(null);
  const [target, setTarget] = useState<SavedResearchReportMetadata | null>(null);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const pending = useRef<AbortController | null>(null), cancel = useRef<HTMLButtonElement>(null);
  const refresh = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null), restore = useRef(false);
  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, []);
  useLayoutEffect(() => {
    if (target) cancel.current?.focus();
    else if (restore.current) {
      restore.current = false;
      if (document.activeElement === document.body) (opener.current?.isConnected ? opener.current : refresh.current)?.focus();
    }
  }, [target]);
  function close() { restore.current = true; setTarget(null); }
  async function act(kind: 'list' | 'delete') {
    if (!client || pending.current || (kind === 'delete' && !target)) return;
    const controller = new AbortController(); pending.current = controller; setBusy(true); setMessage('');
    try {
      if (kind === 'list') {
        const result = await client.researchReports(projectId, controller.signal);
        if (!controller.signal.aborted) { setReports(result.reports.filter(item => item.projectId === projectId)); setMessage('Saved reports refreshed.'); }
      } else if (target) {
        const result = await client.deleteResearchReport(projectId, target.id, target.revision, controller.signal);
        if (controller.signal.aborted) return;
        if (!result.deleted) throw new Error('Invalid deletion');
        setReports(previous => previous?.filter(item => item.id !== target.id) ?? null);
        close(); setMessage('Saved report and its receipt deleted.');
      }
    } catch {
      if (!controller.signal.aborted) { setMessage('Could not confirm the request. Refresh saved reports before retrying.'); close(); }
    } finally { if (pending.current === controller) { pending.current = null; setBusy(false); } }
  }
  return <section aria-labelledby="local-research-reports-title">
    <h4 id="local-research-reports-title">Saved research reports</h4>
    <p>Manage locally saved report records. Opening and exporting report content requires cloud-assisted privacy.</p>
    <Button ref={refresh} type="button" variant="outline" disabled={!client || busy} onClick={() => void act('list')}>Refresh saved reports</Button>
    {message && <p role="status">{message}</p>}
    {reports && (reports.length ? <ul aria-label="Saved research reports">{reports.map(report => <li key={report.id}>
      {report.title} · revision {report.revision} · {report.state}{' '}
      <Button type="button" variant="outline" disabled={busy} onClick={event => { opener.current = event.currentTarget; setTarget(report); }}>
        Delete {report.title}</Button>
    </li>)}</ul> : <p role="status">No saved reports.</p>)}
    {target && <div role="group" aria-label="Confirm report deletion" onKeyDown={event => { if (event.key === 'Escape' && !busy) { event.preventDefault(); close(); } }}>
      <p>Delete {target.title} and its receipt? This cannot be undone.</p>
      <Button ref={cancel} type="button" variant="outline" disabled={busy} onClick={close}>Cancel deletion</Button>{' '}
      <Button type="button" variant="destructive" disabled={busy} onClick={() => void act('delete')}>Confirm report deletion</Button>
    </div>}
  </section>;
}
