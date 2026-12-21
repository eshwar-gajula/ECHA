import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { createApi } from '../api';

export function WorkspaceGitDivergence({ client, projectId, taskId }: {
  client: ReturnType<typeof createApi>; projectId: string; taskId: string;
}) {
  const [open, setOpen] = useState(false);
  const preview = useQuery({ queryKey: ['workspace-git-divergence', projectId, taskId],
    queryFn: ({ signal }) => client.workspaceGitDivergence(projectId, taskId, signal), enabled: open,
    retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false });
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Remote synchronization preview</summary>
    <p>Compares local commits with the cached upstream reference. No network request is made, so the reference may be out of date.</p>
    <button type="button" className="activity-secondary-button" disabled={preview.isFetching}
      onClick={() => void preview.refetch()}>Refresh local preview</button>
    {open && preview.isPending && <p role="status">Loading synchronization preview…</p>}
    {preview.isError && <p role="alert">The local upstream comparison is unavailable.</p>}
    {preview.data && <div role="status">
      <p>Local HEAD <code>{preview.data.head.slice(0, 12)}</code>{preview.data.branch && <> · {preview.data.branch}</>}</p>
      {preview.data.state === 'detached' && <p>HEAD is detached.</p>}
      {preview.data.state === 'no-upstream' && <p>No remote-tracking upstream is configured.</p>}
      {preview.data.state === 'tracking-missing' && <p>The configured upstream is not available locally.</p>}
      {preview.data.state === 'ready' && <p>Upstream {preview.data.upstream} · <code>{preview.data.upstreamHead?.slice(0, 12)}</code> · {preview.data.ahead} ahead · {preview.data.behind} behind</p>}
    </div>}
  </details>;
}
