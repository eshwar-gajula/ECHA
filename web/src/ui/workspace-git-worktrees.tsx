import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { createApi } from '../api';

export function WorkspaceGitWorktrees({ client, projectId, taskId }: {
  client: ReturnType<typeof createApi>; projectId: string; taskId: string;
}) {
  const [open, setOpen] = useState(false);
  const inventory = useQuery({ queryKey: ['workspace-git-worktrees', projectId, taskId],
    queryFn: ({ signal }) => client.workspaceGitWorktrees(projectId, taskId, signal),
    enabled: open, retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false });
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Registered worktrees</summary>
    <p>Read-only inventory. Other worktree paths and lock reasons are withheld.</p>
    <button type="button" className="activity-secondary-button" disabled={inventory.isFetching}
      onClick={() => void inventory.refetch()}>Refresh worktrees</button>
    {inventory.isPending && open && <p role="status">Loading worktrees…</p>}
    {inventory.isError && <p role="alert">Worktree inventory is unavailable for this repository.</p>}
    {inventory.data && <>
      <ul aria-label="Registered worktrees">{inventory.data.worktrees.map(worktree => <li key={worktree.number}>
        <strong>Worktree {worktree.number}{worktree.current ? ' · Current workspace' : ''}</strong>
        {' · '}{worktree.bare ? 'Bare' : worktree.detached ? 'Detached' : worktree.branch ?? 'Branch unavailable'}
        {worktree.head && <> · <code>{worktree.head.slice(0, 12)}</code></>}
        {worktree.locked && ' · Locked'}{worktree.prunable && ' · Prunable'}
      </li>)}</ul>
      {inventory.data.truncated && <p role="status">Additional worktrees are withheld.</p>}
    </>}
  </details>;
}
