import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { createApi } from '../api';
import { describeLocalFetchObservation, type LocalFetchObservation } from '../lib/git-local-fetch-reconciliation';

type FetchPreview = LocalFetchObservation & { fingerprint: string; branch: string; workspaceHead: string };

export function WorkspaceGitLocalFetch({ client, projectId, taskId }: {
  client: ReturnType<typeof createApi>; projectId: string; taskId: string;
}) {
  const [open, setOpen] = useState(false);
  const [approval, setApproval] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState<FetchPreview | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [checking, setChecking] = useState(false);
  const [observation, setObservation] = useState<string | null>(null);
  const openRef = useRef(false);
  const grantRef = useRef<string | null>(null);
  const activeRef = useRef(true);
  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
      if (grantRef.current) {
        void client.revokeWorkspaceLocalFetch(projectId, taskId, grantRef.current).catch(() => {});
        grantRef.current = null;
      }
    };
  }, [client, projectId, taskId]);
  const preview = useQuery({ queryKey: ['workspace-local-fetch-preview', projectId, taskId],
    queryFn: ({ signal }) => client.workspaceLocalFetchPreview(projectId, taskId, signal), enabled: open,
    retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false });
  const approve = useMutation({ mutationFn: (selection: FetchPreview) =>
    client.approveWorkspaceLocalFetch(projectId, taskId, selection.fingerprint),
    onSuccess: (data, selection) => {
      if (!activeRef.current || !openRef.current) {
        void client.revokeWorkspaceLocalFetch(projectId, taskId, data.approvalId).catch(() => {});
        return;
      }
      grantRef.current = data.approvalId; setApproval(data.approvalId); setReviewed(selection); setResult(null);
    } });
  const fetch = useMutation({ mutationFn: (id: string) => client.executeWorkspaceLocalFetch(projectId, taskId, id),
    onSuccess: data => {
      setUncertain(data.status === 'uncertain');
      setResult(data.status === 'updated' ? `Tracking ref updated to ${data.head?.slice(0, 12)}.` : 'Outcome uncertain. Inspect the tracking ref before retrying.');
    },
    onError: () => { setUncertain(true); setResult('Fetch outcome could not be confirmed. Inspect the tracking ref before retrying.'); },
    onSettled: () => { grantRef.current = null; setApproval(null); void preview.refetch(); } });
  const revoke = useMutation({ mutationFn: (id: string) => client.revokeWorkspaceLocalFetch(projectId, taskId, id),
    onSettled: () => { grantRef.current = null; setApproval(null); } });
  const busy = approve.isPending || fetch.isPending || revoke.isPending;
  const displayed = approval && reviewed ? reviewed : preview.data;
  async function inspectFetch() {
    if (!reviewed || checking) return;
    setChecking(true); setObservation(null);
    try {
      const fresh = await preview.refetch();
      if (fresh.isError || !fresh.data) setObservation('The tracking ref could not be refreshed. Inspect the repository before retrying.');
      else setObservation(describeLocalFetchObservation(reviewed, fresh.data));
    } finally { setChecking(false); }
  }
  function refresh() {
    if (approval) { revoke.mutate(approval); setApproval(null); }
    setResult(null); setReviewed(null); setUncertain(false); setObservation(null); approve.reset(); fetch.reset(); void preview.refetch();
  }
  return <details onToggle={event => {
    const next = event.currentTarget.open;
    openRef.current = next; setOpen(next);
    if (!next && grantRef.current && !fetch.isPending) { revoke.mutate(grantRef.current); setApproval(null); }
  }}>
    <summary>Approved local fetch</summary>
    <p>Fetch from the host-configured local repository into a dedicated tracking ref. No network connection, checkout, or push is performed.</p>
    <button type="button" className="activity-secondary-button" disabled={busy || preview.isFetching} onClick={refresh}>Refresh fetch preview</button>
    {open && preview.isPending && <p role="status">Loading local fetch preview…</p>}
    {preview.isError && <p role="alert">Local fetch is unavailable. The host must configure an eligible local source for this project.</p>}
    {displayed && <>
      {preview.data && <p>Branch <code>{preview.data.branch}</code> · Workspace <code>{preview.data.workspaceHead.slice(0, 12)}</code></p>}
      <p>Source <code>{displayed.sourceHead.slice(0, 12)}</code> → <code>{displayed.targetRef}</code></p>
      <p>Previous tracking commit <code>{displayed.previous?.slice(0, 12) ?? 'None'}</code></p>
      {!approval ? <button type="button" className="activity-secondary-button" disabled={busy || preview.isFetching || uncertain}
        onClick={() => { if (preview.data) approve.mutate(preview.data); }}>Approve this local fetch</button> : <>
        <button type="button" className="activity-secondary-button" disabled={busy || !preview.data} onClick={() => {
          if (!reviewed) return;
          setUncertain(false); setObservation(null); fetch.mutate(approval);
        }}>Execute approved fetch</button>{' '}
        <button type="button" className="activity-secondary-button" disabled={busy} onClick={() => revoke.mutate(approval)}>Revoke approval</button>
      </>}
    </>}
    {approve.isError && <p role="alert">Approval failed. Refresh the preview and review it again.</p>}
    {result && <p role="status">{result}</p>}
    {uncertain && reviewed && <div>
      <button type="button" className="activity-secondary-button" disabled={checking || preview.isFetching} onClick={() => void inspectFetch()}>
        {checking ? 'Inspecting…' : 'Inspect current tracking ref'}</button>
      {observation && <p role="status">{observation}</p>}
      <p>Inspection is read-only. No fetch will be retried automatically. Refresh the preview explicitly before preparing another fetch.</p>
    </div>}
  </details>;
}
