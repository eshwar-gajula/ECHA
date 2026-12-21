import type { ActivityEvent, ActivityTask, ActivityStreamStatus } from './activity-center';
import { activityEventDescription, activityEventLabel, activityEventTaskId } from './activity-events';

const visibleStates = new Set(['running', 'queued', 'waiting', 'recovering', 'verifying']);
const priority: Record<string, number> = { running: 0, recovering: 1, waiting: 2, verifying: 3, queued: 4 };
const labels: Record<string, string> = { running: 'Working', recovering: 'Resuming', waiting: 'Waiting', verifying: 'Needs review', queued: 'Queued' };

/** Task state is authoritative. Timeline events only describe the latest recorded update. */
export function currentActivityWork(tasks: readonly ActivityTask[], events: readonly ActivityEvent[]) {
  const latest = new Map<string, ActivityEvent>();
  for (const event of events) {
    const id = activityEventTaskId(event);
    if (id && (!latest.has(id) || latest.get(id)!.sequence < event.sequence)) latest.set(id, event);
  }
  return tasks.flatMap(task => {
    const state = (task.status ?? task.state ?? '').toLowerCase();
    if (!visibleStates.has(state)) return [];
    const event = latest.get(task.id);
    return [{ task, state, label: labels[state]!, update: event
      ? activityEventDescription(event, tasks) ?? activityEventLabel(event.type, event.payload) : null }];
  }).sort((a, b) => priority[a.state]! - priority[b.state]! || (Date.parse(b.task.updatedAt) || 0) - (Date.parse(a.task.updatedAt) || 0)
    || a.task.id.localeCompare(b.task.id));
}

export function ActivityCurrentWork({ tasks, events, streamStatus, onTaskSelect, onTaskActivity, loading = false, error = false }: {
  tasks: readonly ActivityTask[]; events: readonly ActivityEvent[]; streamStatus: ActivityStreamStatus;
  onTaskSelect?: (id: string) => void; onTaskActivity?: (id: string) => void; loading?: boolean; error?: boolean;
}) {
  const work = currentActivityWork(tasks, events);
  const running = work.filter(item => item.state === 'running').length;
  return <section className="activity-section activity-current-work" aria-labelledby="activity-current-work-title">
    <div className="activity-section-heading"><div><p className="activity-eyebrow">CURRENT WORK</p>
      <h2 id="activity-current-work-title">{running && streamStatus === 'connected' && !error ? 'ECHA is working' : 'Work overview'}</h2></div>
      {!loading && !error && <span className="activity-count">{running} {streamStatus === 'connected' ? 'running' : 'last reported running'}</span>}</div>
    {loading && <p className="activity-current-note" role="status">Loading current work…</p>}
    {error && <p className="activity-current-note" role="status">Current task states could not be refreshed. Check Tasks for the latest status.</p>}
    {streamStatus !== 'connected' && <p className="activity-current-note">Live updates are not connected. Showing the latest loaded task states.</p>}
    {work.length === 0 ? !loading && !error && <p className="activity-current-note">No running, queued, waiting or review tasks in the loaded project.</p>
      : <><ul className="activity-current-list">{work.slice(0, 3).map(({ task, state, label, update }) => <li key={task.id}>
        <div><span className={`activity-agent-state ${state}`}>{label}</span><h3>{task.title}</h3>
          {update && <p>Latest update · {update}</p>}</div>
        <div>{onTaskSelect && <button type="button" className="activity-event-link" aria-label={`Open task: ${task.title}`}
          onClick={() => onTaskSelect(task.id)}>Open task</button>}
        {onTaskActivity && <button type="button" className="activity-event-link" aria-label={`View activity for ${task.title}`}
          onClick={() => onTaskActivity(task.id)}>View activity</button>}</div>
      </li>)}</ul>{work.length > 3 && <p className="activity-current-note">Showing 3 of {work.length} current tasks. Open Tasks for the full list.</p>}</>}
  </section>;
}
