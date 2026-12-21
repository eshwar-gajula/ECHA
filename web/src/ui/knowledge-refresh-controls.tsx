import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { createApi } from '../api';
import { Button } from './button';

type Props = { client: ReturnType<typeof createApi>; projectId: string; hasRoot: boolean };
export function refreshTime(value: string | null): { label: string; dateTime: string } | null {
  if (!value) return null;
  const time = new Date(value);
  if (!Number.isFinite(time.getTime())) return null;
  return { label: time.toLocaleString(), dateTime: time.toISOString() };
}
export function KnowledgeRefreshControls({ client, projectId, hasRoot }: Props) {
  const cache = useQueryClient();
  const key = ['project', projectId, 'knowledge-refresh'] as const;
  const status = useQuery({ queryKey: key, queryFn: ({ signal }) => client.knowledgeRefreshStatus(projectId, signal),
    refetchInterval: query => query.state.data?.enabled ? 60_000 : false });
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState('');
  const [error, setError] = React.useState('');
  const mounted = React.useRef(true);
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function change(enable: boolean) {
    const generation = status.data?.generation;
    if (busy || (enable && !generation)) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = enable ? await client.enableKnowledgeRefresh(projectId, generation!) : await client.disableKnowledgeRefresh(projectId);
      if (!mounted.current) return;
      cache.setQueryData(key, result);
      setNotice(enable ? 'Local background refresh approved for this indexed folder.' : 'Background refresh disabled.');
    } catch {
      if (mounted.current) { setError('Could not change refresh approval. Check the indexed folder and try again.'); void status.refetch(); }
    } finally { if (mounted.current) setBusy(false); }
  }
  const state = status.data?.state;
  const lastScan = refreshTime(status.data?.lastSuccessfulScan ?? null);
  const nextAttempt = refreshTime(status.data?.nextAttempt ?? null);
  return <div className="knowledge-refresh-controls" aria-label="Local background refresh">
    <p className="help-text">Background refresh scans the approved local folder periodically. Changes and deletions update this project’s index. No model or network requests are made.</p>
    {status.isPending && <p role="status">Loading refresh status…</p>}
    {status.isError && <p role="alert">Refresh status is unavailable. <Button variant="ghost" size="sm" onClick={() => void status.refetch()}>Retry status</Button></p>}
    {status.data && <p className="help-text" role="status">Background refresh {state === 'retrying' ? 'is waiting to retry after a folder or permission change' : state === 'pending' ? 'is approved and waiting for its first scan' : state === 'ready' ? 'is active' : 'is off'}.</p>}
    {status.data?.enabled && lastScan && <p className="help-text">Last successful scan <time dateTime={lastScan.dateTime}>{lastScan.label}</time></p>}
    {status.data?.enabled && nextAttempt && <p className="help-text">Next eligible scan <time dateTime={nextAttempt.dateTime}>{nextAttempt.label}</time></p>}
    {status.data && <Button variant="secondary" size="sm" type="button" disabled={busy || (!status.data.enabled && (!hasRoot || !status.data.generation))}
      onClick={() => void change(!status.data!.enabled)}>{status.data.enabled ? 'Disable background refresh' : 'Approve background refresh'}</Button>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
