import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { createApi } from '../api';
import { Button } from './button';

type Client = ReturnType<typeof createApi>;
type PatchPage = Awaited<ReturnType<Client['taskPatchProposals']>>;

/** The task-scoped list remains reachable even when the project inbox is truncated. */
export function TaskPatchReviews({ client, projectId, taskId, onReview }: {
  client: Client; projectId: string; taskId: string; onReview(item: PatchPage['items'][number]): void;
}) {
  const [cursors, setCursors] = useState<Array<string | undefined>>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const query = useQuery({ queryKey: ['task-patch-reviews', projectId, taskId, cursor ?? ''],
    queryFn: () => client.taskPatchProposals(projectId, taskId, cursor) });
  if (!query.isPending && !query.isError && !query.data?.items.length && cursors.length === 1) return null;
  return <section className="inline-form" aria-label="Outstanding file proposals">
    <h3>Outstanding file proposals</h3>
    {query.isPending ? <p role="status">Loading proposals…</p> : query.isError ? <div><p role="alert">Could not load this task’s proposals.</p>
      <Button type="button" variant="outline" onClick={() => void query.refetch()}>Try again</Button></div> : <>
      {query.data.items.length ? <ul>{query.data.items.map(item => <li key={item.id}>
        <Button type="button" variant="outline" onClick={() => onReview(item)} aria-label={`Review ${item.path}, ${item.state.replace('-', ' ')}, proposal ${item.id.slice(0, 8)}`}>
          Review {item.path} · {item.state.replace('-', ' ')} · {item.id.slice(0, 8)}</Button>
      </li>)}</ul> : <p role="status">No outstanding proposals on this page.</p>}
      <div className="knowledge-actions">{cursors.length > 1 && <Button type="button" variant="outline" onClick={() => setCursors(current => current.slice(0, -1))}>Previous proposals</Button>}
        {query.data.nextCursor && <Button type="button" variant="outline" onClick={() => setCursors(current => [...current, query.data.nextCursor!])}>Next proposals</Button>}</div>
    </>}
  </section>;
}
