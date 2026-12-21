import { useLayoutEffect, useRef, useState } from 'react';
import type { AgentRunActivity } from '../api';
import type { ActivityEvent, ActivityTask } from './activity-center';
import { activityEventDescription, activityEventLabel, activityEventTaskId } from './activity-events';

const pageSize = 12;
const openStates = new Set(['queued', 'running', 'waiting', 'verifying', 'recovering', 'blocked', 'paused']);
const labels: Record<AgentRunActivity['state'], string> = {
  queued: 'Queued', paused: 'Paused', running: 'Working', waiting: 'Waiting', verifying: 'Needs review', completed: 'Completed',
  failed: 'Failed', blocked: 'Blocked', cancelled: 'Cancelled', recovering: 'Resuming'
};
function specialistLabel(role: AgentRunActivity['specialist']): string {
  return role === 'ui-ux' ? 'UI and UX' : role.replaceAll('-', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
}
export function filterSpecialistRuns(runs: readonly AgentRunActivity[], state: 'all' | 'open' | 'finished', search: string): AgentRunActivity[] {
  const terms = search.toLocaleLowerCase().trim().split(/\s+/u).filter(Boolean);
  return runs.filter(run => (state === 'all' || (state === 'open' ? openStates.has(run.state) : !openStates.has(run.state))) &&
    terms.every(term => [run.objective, run.parentTitle, specialistLabel(run.specialist), labels[run.state]].join(' ').toLocaleLowerCase().includes(term)));
}

export function ActivitySpecialists({ runs, events, tasks, truncated, loading, loadingMore = false, error, onRetry, onLoadMore, onTaskSelect }: {
  runs: readonly AgentRunActivity[]; events: readonly ActivityEvent[]; tasks: readonly ActivityTask[];
  truncated: boolean; loading: boolean; loadingMore?: boolean; error: string | null; onRetry?: () => void; onLoadMore?: () => void; onTaskSelect?: (id: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [state, setState] = useState<'all' | 'open' | 'finished'>('all');
  const [limit, setLimit] = useState(pageSize);
  const focusIndex = useRef<number | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const visible = filterSpecialistRuns(runs, state, search);
  const openCount = runs.filter(run => openStates.has(run.state)).length;
  useLayoutEffect(() => {
    if (focusIndex.current === null) return;
    const target = list.current?.querySelectorAll<HTMLElement>('.activity-agent-run h3')[focusIndex.current];
    if (target) { target.focus(); focusIndex.current = null; }
  }, [limit, runs]);
  return <section className="activity-section activity-agent-runs" aria-labelledby="agent-run-list-title" aria-busy={loading}>
    <div className="activity-section-heading"><div><p className="activity-eyebrow">SPECIALIST WORK</p><h2 id="agent-run-list-title">Agents at work</h2></div>
      <span className="activity-count" aria-label={`${openCount} loaded specialist assignments open`}>{openCount} open</span></div>
    <p className="activity-agent-intro">Delegated agents and milestones from this project’s saved tasks.</p>
    {error && <div className="activity-error" role="alert"><span>Agent activity could not be loaded: {error}</span>
      {onRetry && <button type="button" className="activity-secondary-button" onClick={onRetry}>Retry</button>}</div>}
    {loading && <p className="activity-loading" role="status">Loading delegated agent activity…</p>}
    {!loading && !error && runs.length === 0 && <div className="activity-empty"><p>No specialist work has been assigned in this project yet.</p>
      <p>Open a task in Tasks to assign a research, coding, testing or review specialist.</p></div>}
    {runs.length > 0 && <>
      <fieldset className="activity-filters"><legend className="sr-only">Filter specialist work</legend>
        <label className="activity-search">Search specialists<input ref={searchInput} type="search" value={search} maxLength={200}
          placeholder="Search tasks or specialist roles" onChange={event => { setSearch(event.target.value); setLimit(pageSize); }} /></label>
        <label>Assignment status<select value={state} onChange={event => { setState(event.target.value as typeof state); setLimit(pageSize); }}>
          <option value="all">All assignments</option><option value="open">Open</option><option value="finished">Finished</option>
        </select></label>
        {(search || state !== 'all') && <button type="button" className="activity-secondary-button" onClick={() => {
          setSearch(''); setState('all'); setLimit(pageSize); searchInput.current?.focus();
        }}>Clear specialist filters</button>}
        <p className="activity-filter-hint" role="status">Showing {Math.min(limit, visible.length)} of {visible.length} matching loaded assignments.</p>
      </fieldset>
      {visible.length === 0 && <p className="activity-empty">No loaded specialist assignments match these filters.</p>}
      <ul className="activity-agent-run-list" ref={list}>{visible.slice(0, limit).map(run => {
        const agentTask = tasks.find(task => task.id === run.childTaskId) ?? {
          id: run.childTaskId, title: run.objective, state: run.state, updatedAt: run.updatedAt
        };
        const latest = events.filter(event => activityEventTaskId(event) === run.childTaskId)
          .sort((a, b) => b.sequence - a.sequence)[0];
        const latestText = latest ? activityEventDescription(latest, [...tasks, agentTask]) ?? activityEventLabel(latest.type)
          : run.latestEventType ? activityEventLabel(run.latestEventType) : 'Specialist task saved';
        const date = latest?.createdAt ?? run.latestEventAt;
        return <li className="activity-agent-run" key={run.assignmentId} data-agent-assignment-id={run.assignmentId} data-agent-task-id={run.childTaskId}>
          <div className="activity-agent-run-icon" aria-hidden="true">{specialistLabel(run.specialist).slice(0, 1)}</div>
          <div className="activity-agent-run-main"><div className="activity-agent-run-heading"><div>
            <span className="activity-agent-name">{specialistLabel(run.specialist)} specialist</span>
            <span className={`activity-agent-state ${run.state}`}>{labels[run.state]}</span></div>
            <time dateTime={run.updatedAt}>Updated {new Date(run.updatedAt).toLocaleString()}</time></div>
            <h3 tabIndex={-1}>{run.objective}</h3><p className="activity-agent-parent">For: {run.parentTitle}</p>
            {run.progress && <div className="activity-agent-progress-block"><div className="activity-agent-progress-copy">
              <span>Plan progress</span><span>{run.progress.completed} of {run.progress.total} steps</span></div>
              <progress className="activity-agent-progress" aria-label={`${specialistLabel(run.specialist)} plan progress`}
                max={run.progress.total} value={run.progress.completed} />
              {run.currentStep && <p className="activity-agent-step">Current step: {run.currentStep}</p>}</div>}
            <p className="activity-agent-last-event"><span>Latest update:</span> {latestText}{date && <> · <time dateTime={date}>{new Date(date).toLocaleString()}</time></>}</p>
            {run.state === 'verifying' && <p className="activity-agent-review-note">Review the task evidence before treating the specialist’s claims as verified.</p>}
            <div className="activity-agent-actions"><button type="button" className="activity-event-link" disabled={!onTaskSelect}
              aria-label={`Open specialist task: ${run.objective}`} onClick={() => onTaskSelect?.(run.childTaskId)}>Open specialist task</button>
              <span className="activity-agent-task-id">Task {run.childTaskId.slice(0, 8)}</span></div>
          </div></li>;
      })}</ul>
      {visible.length > limit && <button type="button" className="activity-secondary-button" onClick={() => {
        focusIndex.current = limit; setLimit(value => value + pageSize);
      }}>Show more specialist assignments</button>}
      {truncated && <><p className="activity-approval-note">Search and filters apply to loaded assignments. Load older assignments to expand the results.</p>
        {onLoadMore && <button type="button" className="activity-secondary-button" disabled={loadingMore} onClick={() => {
          focusIndex.current = visible.length; setLimit(value => Math.max(value, visible.length + pageSize)); onLoadMore();
        }}>{loadingMore ? 'Loading older assignments…' : 'Load older specialist assignments'}</button>}</>}
    </>}
  </section>;
}
