import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { createApi, PersonalAgentScheduleOccurrence } from '../api';
import { Button } from './button';

/** Inspect persisted occurrences without starting or changing any task. */
export function occurrenceLabel(item: Pick<PersonalAgentScheduleOccurrence, 'state' | 'dueAt'>): string {
  return item.state === 'promoted' ? 'Task created' : item.dueAt === null ? 'Skipped nonexistent local time' : 'Skipped overdue occurrence';
}

export function PersonalAgentScheduleHistory({ client, projectId, agentId, scheduleId, timeZone, onOpenTask }: {
  client: ReturnType<typeof createApi> | null; projectId: string; agentId: string; scheduleId: string; timeZone: string;
  onOpenTask?: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [cursors, setCursors] = useState<Array<string | undefined>>([undefined]);
  const before = cursors[cursors.length - 1];
  const history = useQuery({ queryKey: ['personal-agent-schedule-occurrences', projectId, agentId, scheduleId, before ?? ''],
    queryFn: ({ signal }) => client!.personalAgentScheduleOccurrences(projectId, agentId, scheduleId, before, signal),
    enabled: !!client && open, retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false });
  return <details onToggle={event => { setOpen(event.currentTarget.open); if (!event.currentTarget.open) setCursors([undefined]); }}>
    <summary>Occurrence history</summary>
    <p>Recorded runs and skipped dates in {timeZone}, newest first. Missed dates may be grouped into a single record.</p>
    <Button type="button" size="sm" variant="outline" disabled={!client || history.isFetching}
      onClick={() => { setCursors([undefined]); if (cursors.length === 1) void history.refetch(); }}>Refresh history</Button>
    {open && history.isPending && <p role="status">Loading occurrence history…</p>}
    {open && history.isError && <p role="alert">Occurrence history could not be loaded. Refresh to try again.</p>}
    {open && history.data && <>
      {history.data.occurrences.length ? <ol aria-label="Recorded occurrences">{history.data.occurrences.map(item => <li key={item.id}>
        <strong>{occurrenceLabel(item)}</strong> · {item.localDateTime.replace('T', ' ')}
        {item.coalescedCount > 0 && <p>{item.coalescedCount} additional date(s) grouped through {item.coalescedThroughLocalDateTime?.replace('T', ' ') ?? 'an unknown date'}.</p>}
        {item.taskId && onOpenTask && <Button type="button" size="sm" variant="outline" onClick={() => onOpenTask(item.taskId!)}>Open task</Button>}
      </li>)}</ol> : <p>No occurrences recorded on this page.</p>}
      <div><Button type="button" size="sm" variant="outline" disabled={cursors.length < 2 || history.isFetching}
        onClick={() => setCursors(current => current.slice(0, -1))}>Newer records</Button>{' '}
        <Button type="button" size="sm" variant="outline" disabled={!history.data.nextBefore || history.isFetching}
          onClick={() => { if (history.data?.nextBefore) setCursors(current => [...current, history.data!.nextBefore!]); }}>Older records</Button></div>
    </>}
  </details>;
}
