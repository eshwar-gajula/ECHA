import { ArrowRight, Inbox } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { createApi, ProjectInboxItem } from '../api';
import { projectInboxQueryOptions } from '../query';
import { Button } from './button';

type Decision = Extract<ProjectInboxItem, { kind: 'task-review' | 'tool-effect-review' | 'patch-review' | 'agent-question' }>;

/** The inbox endpoint is project-scoped. Only unresolved decisions belong in this panel. */
export function pendingProjectDecisions(items: readonly ProjectInboxItem[]): Decision[] {
  return items.filter((item): item is Decision => item.kind === 'task-review' || item.kind === 'tool-effect-review' ||
    item.kind === 'patch-review' || item.kind === 'agent-question' && item.state === 'open')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

type Props = {
  client: ReturnType<typeof createApi> | null;
  projectId: string;
  disabled?: boolean;
  onReview(itemId: string): void;
  onOpenQuestion(itemId: string): void;
  onOpenInbox(): void;
};

function decisionLabel(item: Decision) {
  if (item.kind === 'agent-question') return 'Needs your answer';
  if (item.kind === 'patch-review') return 'Proposed file change';
  if (item.kind === 'tool-effect-review') return 'Tool outcome review';
  return 'Task review';
}

export function searchProjectDecisions(items: readonly Decision[], search: string): Decision[] {
  const terms = search.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  return items.filter(item => [item.title, item.taskId, decisionLabel(item)].some(field => {
    const value = field.toLocaleLowerCase();
    return terms.every(term => value.includes(term));
  }));
}

export function ProjectPendingDecisions({ client, projectId, disabled = false, onReview, onOpenQuestion, onOpenInbox }: Props) {
  return <DecisionPanel key={projectId} {...{ client, projectId, disabled, onReview, onOpenQuestion, onOpenInbox }} />;
}

function DecisionPanel({ client, projectId, disabled = false, onReview, onOpenQuestion, onOpenInbox }: Props) {
  const query = useQuery(projectInboxQueryOptions(client, projectId));
  const decisions = pendingProjectDecisions(query.data?.items ?? []);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(6);
  const panel = useRef<HTMLElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusIndex = useRef<number | null>(null);
  const matches = searchProjectDecisions(decisions, search);
  const visible = matches.slice(0, limit);
  useLayoutEffect(() => {
    if (focusIndex.current === null) return;
    const index = focusIndex.current; focusIndex.current = null;
    (panel.current?.querySelectorAll<HTMLButtonElement>('.project-content-row')[index] ?? heading.current)?.focus();
  }, [limit]);
  return <section ref={panel} className="project-content-panel" aria-labelledby="project-decisions-title" data-project-id={projectId}>
    <header className="project-content-heading"><Inbox aria-hidden="true" /><h4 ref={heading} tabIndex={-1} id="project-decisions-title">Pending decisions</h4>
      <span>{query.isPending ? '…' : query.isError ? 'Unavailable' : `${decisions.length}${query.data?.truncated ? '+' : ''}`}</span></header>
    {client && !query.isPending && !query.isError && decisions.length > 0 && <div className="project-workspace-search">
      <label htmlFor="project-decision-search">Search pending decisions</label>{' '}
      <div className="project-workspace-search-controls"><input ref={searchInput} id="project-decision-search" type="search" value={search} aria-describedby="project-decision-search-status"
        placeholder="Task name, ID or decision type" onChange={event => { setSearch(event.target.value); setLimit(6); }} />{' '}
      {search && <Button variant="outline" size="sm" onClick={() => { searchInput.current?.focus(); setSearch(''); setLimit(6); }}>Clear search</Button>}</div>
      <p id="project-decision-search-status" className="project-content-note" role="status">Showing {visible.length} of {matches.length} matching decisions.
        {query.data?.truncated ? ' The inbox result is limited; open the project inbox to review available items.' : ''}</p>
    </div>}
    {client && !query.isPending && !query.isError && decisions.length === 0 && query.data?.truncated &&
      <p className="project-content-note" role="status">The inbox result is limited. Open the project inbox to review available items.</p>}
    {!client ? <p className="project-content-state" role="status">Connect to ECHA to load project decisions.</p>
      : query.isPending ? <p className="project-content-state" role="status">Loading project decisions…</p>
      : query.isError ? <div className="project-content-error"><p role="alert">Could not load this project’s decisions.</p>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>Try again</Button></div>
      : decisions.length === 0 ? <p className="project-content-state" role="status">No pending decisions in the current inbox results.</p>
      : matches.length === 0 ? <p className="project-content-state" role="status">No pending decisions match your search.</p>
      : <ul className="project-content-list">{visible.map(item => <li key={item.id}>
        <button type="button" className="project-content-row" disabled={disabled}
          aria-label={`${item.kind === 'agent-question' ? 'Open inbox question' : 'Review'}: ${item.title}`}
          onClick={() => item.kind === 'agent-question' ? onOpenQuestion(item.id) : onReview(item.id)}>
          <span><strong>{item.title}</strong><small>{decisionLabel(item)}</small></span><ArrowRight aria-hidden="true" />
        </button>
      </li>)}</ul>}
    {matches.length > limit && <Button variant="outline" size="sm" className="project-contents-action"
      onClick={() => { focusIndex.current = limit; setLimit(current => current + 24); }}>Show more decisions</Button>}
    {limit > 6 && <Button variant="outline" size="sm" className="project-contents-action"
      onClick={() => { focusIndex.current = 0; setLimit(6); }}>Show fewer decisions</Button>}
    {client && !query.isPending && !query.isError && <Button variant="outline" size="sm" className="project-contents-action"
      onClick={onOpenInbox} disabled={disabled}>Open project inbox</Button>}
  </section>;
}
