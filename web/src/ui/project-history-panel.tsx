import { useInfiniteQuery } from '@tanstack/react-query';
import { useLayoutEffect, useRef } from 'react';
import type { createApi, ProjectEvent } from '../api';
import { projectEventHistoryQueryOptions } from '../query';
import { activityEventArtifactId, activityEventDescription, activityEventLabel, activityEventTaskId } from './activity-events';
import { Button } from './button';

export function projectHistoryEvents(pages: readonly { events: readonly ProjectEvent[] }[], projectId: string): ProjectEvent[] {
  const events = new Map<number, ProjectEvent>();
  for (const page of pages) for (const event of page.events) if (event.scopeId === projectId) events.set(event.sequence, event);
  return [...events.values()].sort((a, b) => b.sequence - a.sequence);
}

export function ProjectHistoryPanel({ client, projectId, onTask, onArtifact }: {
  client: ReturnType<typeof createApi> | null; projectId: string; onTask?: (id: string) => void; onArtifact?: (id: string) => void;
}) {
  const query = useInfiniteQuery(projectEventHistoryQueryOptions(client, projectId));
  const events = projectHistoryEvents(query.data?.pages ?? [], projectId);
  const list = useRef<HTMLOListElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const pending = useRef<{ oldest: number; trigger: HTMLButtonElement } | null>(null);
  useLayoutEffect(() => {
    const request = pending.current;
    if (!request || query.isFetchingNextPage) return;
    const next = events.find(event => event.sequence < request.oldest);
    if (!next && !query.isFetchNextPageError && query.hasNextPage) return;
    pending.current = null;
    if (document.activeElement !== request.trigger && document.activeElement !== document.body) return;
    (next ? list.current?.querySelector<HTMLElement>(`[data-sequence="${next.sequence}"] h5`) : heading.current)?.focus();
  }, [query.isFetchingNextPage, query.isFetchNextPageError, query.hasNextPage, events]);
  function load(trigger: HTMLButtonElement) {
    if (query.isFetchingNextPage) return;
    pending.current = { oldest: events.at(-1)?.sequence ?? Infinity, trigger };
    void query.fetchNextPage();
  }
  return <section className="project-content-panel" aria-labelledby="project-history-title" data-project-id={projectId}>
    <header className="project-content-heading"><h4 id="project-history-title" ref={heading} tabIndex={-1}>Project history</h4></header>
    {!client ? <p role="status">Connect to ECHA to load project history.</p>
      : query.isPending ? <p role="status">Loading project history…</p>
      : query.isError && !query.data ? <div role="alert">Could not load project history. <Button variant="outline" onClick={() => void query.refetch()}>Try again</Button></div>
      : !events.length ? <p role="status">No recorded project activity yet.</p>
      : <><ol ref={list} className="project-content-list" aria-label="Project history events">{events.map(event => {
        const taskId = activityEventTaskId(event), artifactId = activityEventArtifactId(event);
        const description = activityEventDescription(event, []);
        return <li key={event.id} data-sequence={event.sequence}>
          <h5 tabIndex={-1}>{activityEventLabel(event.type, event.payload)}</h5>
          {description && <p>{description}</p>}
          <time dateTime={event.createdAt}>{Number.isFinite(Date.parse(event.createdAt)) ? new Date(event.createdAt).toLocaleString() : 'Time unavailable'}</time>
          {taskId && onTask && <Button variant="outline" size="sm" aria-label={`Open task for ${activityEventLabel(event.type, event.payload)} · ${taskId}`} onClick={() => onTask(taskId)}>Open task</Button>}
          {artifactId && onArtifact && <Button variant="outline" size="sm" aria-label={`Open artifact for ${activityEventLabel(event.type, event.payload)} · ${artifactId}`} onClick={() => onArtifact(artifactId)}>Open artifact</Button>}
        </li>;
      })}</ol>
      {query.isFetchNextPageError && <p role="alert">Older history could not be loaded. Existing entries remain available.</p>}
      {query.hasNextPage && <Button variant="outline" disabled={query.isFetchingNextPage} onClick={event => load(event.currentTarget)}>
        {query.isFetchingNextPage ? 'Loading older history…' : query.isFetchNextPageError ? 'Retry older history' : 'Load older history'}</Button>}
      {!query.hasNextPage && <p role="status">End of recorded project history.</p>}</>}
  </section>;
}
