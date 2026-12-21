import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { createApi } from '../api';
import { Button } from './button';

export function PersonalAgentTriggerHistory({ client, projectId, agentId, triggerId, onOpenTask }: {
  client: ReturnType<typeof createApi> | null; projectId: string; agentId: string; triggerId: string;
  onOpenTask?: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [cursors, setCursors] = useState<Array<number | undefined>>([undefined]);
  const before = cursors[cursors.length - 1];
  const history = useQuery({ queryKey: ['personal-agent-trigger-fires', projectId, agentId, triggerId, before ?? 0],
    queryFn: ({ signal }) => client!.personalAgentTriggerFires(projectId, agentId, triggerId, before, signal),
    enabled: !!client && open, retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false });
  return <details onToggle={event => { setOpen(event.currentTarget.open); if (!event.currentTarget.open) setCursors([undefined]); }}>
    <summary>Trigger history</summary>
    <p>Inspect the source task and follow-up created by each matching event.</p>
    <Button type="button" size="sm" variant="outline" disabled={!client || history.isFetching}
      onClick={() => { setCursors([undefined]); if (cursors.length === 1) void history.refetch(); }}>Refresh history</Button>
    {open && history.isPending && <p role="status">Loading trigger history…</p>}
    {open && history.isError && <p role="alert">Trigger history could not be loaded. Refresh to try again.</p>}
    {open && history.data && <>
      {history.data.fires.length ? <ol aria-label="Trigger events">{history.data.fires.map(fire => <li key={fire.id}>
        <strong>{fire.sourceEventType === 'task.failed' ? 'Task failed' : 'Task needed attention'}</strong>{' · '}
        <time dateTime={fire.createdAt}>{new Date(fire.createdAt).toLocaleString()}</time>
        <p>Notification {fire.notificationState}{fire.notificationDueAt ? ` · Due ${new Date(fire.notificationDueAt).toLocaleString()}` : ''}</p>
        {onOpenTask ? <><Button type="button" size="sm" variant="outline" onClick={() => onOpenTask(fire.sourceTaskId)}>Open source task</Button>{' '}
          <Button type="button" size="sm" variant="outline" onClick={() => onOpenTask(fire.taskId)}>Open follow-up task</Button></> :
          <p>Source {fire.sourceTaskId} · Follow-up {fire.taskId}</p>}
      </li>)}</ol> : <p>No visible trigger events recorded.</p>}
      <div><Button type="button" size="sm" variant="outline" disabled={cursors.length < 2 || history.isFetching}
        onClick={() => setCursors(current => current.slice(0, -1))}>Newer records</Button>{' '}
        <Button type="button" size="sm" variant="outline" disabled={!history.data.nextBefore || history.isFetching}
          onClick={() => { if (history.data?.nextBefore) setCursors(current => [...current, history.data!.nextBefore!]); }}>Older records</Button></div>
    </>}
  </details>;
}
