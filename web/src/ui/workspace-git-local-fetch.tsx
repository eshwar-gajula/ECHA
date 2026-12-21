import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { createApi } from '../api';

export function WorkspaceGitLocalFetch({ client, projectId, taskId }: {
  client: ReturnType<typeof createApi>; projectId: string; taskId: string;
}) {
  const [open, setOpen] = useState(false);
  const [approval, setApproval] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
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
  const approve = useMutation({ mutationFn: (fingerprint: string) => client.approveWorkspaceLocalFetch(projectId, taskId, fingerprint),
    onSuccess: data => {
      if (!activeRef.current || !openRef.current) {
        void client.revokeWorkspaceLocalFetch(projectId, taskId, data.approvalId).catch(() => {});
        return;
      }
      grantRef.current = data.approvalId; setApproval(data.approvalId); setResult(null);
    } });
  const fetch = useMutation({ mutationFn: (id: string) => client.executeWorkspaceLocalFetch(projectId, taskId, id),
    onSuccess: data => setResult(data.status === 'updated' ? `Tracking ref updated to ${data.head?.slice(0, 12)}.` : 'Outcome uncertain. Inspect the tracking ref before retrying.'),
    onError: () => setResult('Fetch failed or approval expired. Refresh the preview before retrying.'),
    onSettled: () => { grantRef.current = null; setApproval(null); void preview.refetch(); } });
  const revoke = useMutation({ mutationFn: (id: string) => client.revokeWorkspaceLocalFetch(projectId, taskId, id),
    onSettled: () => { grantRef.current = null; setApproval(null); } });
  const busy = approve.isPending || fetch.isPending || revoke.isPending;
  function refresh() {
    if (approval) { revoke.mutate(approval); setApproval(null); }
    setResult(null); approve.reset(); fetch.reset(); void preview.refetch();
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
    {preview.data && <>
      <p>Branch <code>{preview.data.branch}</code> · Workspace <code>{preview.data.workspaceHead.slice(0, 12)}</code></p>
      <p>Source <code>{preview.data.sourceHead.slice(0, 12)}</code> → <code>{preview.data.targetRef}</code></p>
      <p>Previous tracking commit <code>{preview.data.previous?.slice(0, 12) ?? 'None'}</code></p>
      {!approval ? <button type="button" className="activity-secondary-button" disabled={busy || preview.isFetching}
        onClick={() => approve.mutate(preview.data!.fingerprint)}>Approve this local fetch</button> : <>
        <button type="button" className="activity-secondary-button" disabled={busy} onClick={() => fetch.mutate(approval)}>Execute approved fetch</button>{' '}
        <button type="button" className="activity-secondary-button" disabled={busy} onClick={() => revoke.mutate(approval)}>Revoke approval</button>
      </>}
    </>}
    {approve.isError && <p role="alert">Approval failed. Refresh the preview and review it again.</p>}
    {result && <p role="status">{result}</p>}
  </details>;
}
