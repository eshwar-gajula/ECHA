import { useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, ListTodo } from 'lucide-react';
import type { createApi, Task } from '../api';
import { projectTasksQueryOptions } from '../query';
import { Button } from './button';

type Props = {
  client: ReturnType<typeof createApi> | null;
  projectId: string;
  disabled?: boolean;
  onSelectTask(taskId: string): void;
  onBrowseTasks(): void;
};

/** Stable, project-scoped ordering for the compact recent-work panel. */
export function recentProjectTasks(tasks: readonly Task[], projectId: string): Task[] {
  return tasks.filter(task => task.projectId === projectId).sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
}

export function searchProjectTasks(tasks: readonly Task[], search: string): Task[] {
  const terms = search.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  return tasks.filter(task => terms.every(term => `${task.objective} ${task.id} ${task.state}`.toLocaleLowerCase().includes(term)));
}

export function ProjectRecentTasks({ client, projectId, disabled = false, onSelectTask, onBrowseTasks }: Props) {
  const query = useQuery(projectTasksQueryOptions(client, projectId));
  const tasks = recentProjectTasks(query.data ?? [], projectId);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(6);
  const searchInput = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const panel = useRef<HTMLElement>(null);
  const focusIndex = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focusIndex.current === null) return;
    const index = focusIndex.current; focusIndex.current = null;
    (panel.current?.querySelectorAll<HTMLButtonElement>('.project-content-row')[index] ?? heading.current)?.focus();
  }, [limit]);
  const matches = searchProjectTasks(tasks, search);
  const visible = matches.slice(0, limit);
  return <section ref={panel} className="project-content-panel" aria-labelledby="project-recent-tasks-title" data-project-id={projectId}>
    <header className="project-content-heading"><ListTodo aria-hidden="true" /><h4 id="project-recent-tasks-title" ref={heading} tabIndex={-1}>Project tasks</h4>
      <span>{query.isPending ? '…' : query.isError ? 'Unavailable' : tasks.length}</span></header>
    {client && !query.isPending && !query.isError && tasks.length > 0 && <div>
      <label htmlFor="project-task-search">Search project tasks</label>{' '}
      <input id="project-task-search" ref={searchInput} type="search" value={search} placeholder="Name, ID or status"
        onChange={event => { setSearch(event.target.value); setLimit(6); }} aria-describedby="project-task-search-status" />{' '}
      {search && <Button variant="outline" size="sm" onClick={() => { searchInput.current?.focus(); setSearch(''); setLimit(6); }}>Clear search</Button>}
      <p id="project-task-search-status" role="status" aria-live="polite">Showing {visible.length} of {matches.length} matching tasks · {tasks.length} in this project.</p>
    </div>}
    {!client ? <p className="project-content-state" role="status">Connect to ECHA to load project tasks.</p>
      : query.isPending ? <p className="project-content-state" role="status">Loading project tasks…</p>
      : query.isError ? <div className="project-content-error"><p role="alert">Could not load this project’s tasks.</p>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>Try again</Button></div>
      : tasks.length === 0 ? <p className="project-content-state" role="status">No tasks in this project yet.</p>
      : matches.length === 0 ? <p className="project-content-state" role="status">No project tasks match your search.</p>
      : <ul className="project-content-list">{visible.map(task => <li key={task.id}>
        <button type="button" className="project-content-row" aria-label={`Open task: ${task.objective}`}
          onClick={() => onSelectTask(task.id)} disabled={disabled}>
          <span><strong>{task.objective}</strong><small>{task.state} · {formatUpdated(task.updatedAt)}</small></span>
          <ChevronRight aria-hidden="true" />
        </button>
      </li>)}</ul>}
    {matches.length > limit && <Button variant="outline" size="sm" className="project-contents-action"
      onClick={() => { focusIndex.current = limit; setLimit(current => current + 24); }}>
      Show more tasks</Button>}
    {limit > 6 && <Button variant="outline" size="sm" className="project-contents-action"
      onClick={() => { focusIndex.current = 0; setLimit(6); }}>Show fewer tasks</Button>}
    {client && !query.isPending && !query.isError && <Button variant="outline" size="sm" className="project-contents-action"
      onClick={onBrowseTasks} disabled={disabled}>Browse all tasks</Button>}
  </section>;
}

function formatUpdated(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? 'Date unavailable' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
}
