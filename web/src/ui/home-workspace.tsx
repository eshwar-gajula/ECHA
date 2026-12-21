import { useEffect, useState } from 'react';
import type { PersonalAgentDaemonStatus } from '../api';
import { activityEventArtifactId, activityEventDescription, activityEventLabel, activityEventTaskId } from './activity-events';
import type { ActivityEvent, ActivityInboxItem, ActivityStreamStatus, ActivityTask } from './activity-center';
import { filterInboxItems } from './inbox-filters';
import { HomeActivityList } from './home-activity-list';
import { HomeActivityAnnouncement } from './home-activity-announcement';
import { HomeTaskComposer, type HomeTaskDraft } from './home-task-composer';
import { currentActivityWork } from './activity-current-work';
import { HomeRecentArtifacts } from './home-recent-artifacts';
import type { ProjectArtifactMetadata } from '../api';

export type HomeWorkspaceProps = {
  projectId?: string | null;
  projectName: string | null;
  taskDraft?: HomeTaskDraft;
  tasks: readonly ActivityTask[];
  events: readonly ActivityEvent[];
  inboxItems: readonly ActivityInboxItem[];
  backgroundDaemonStatus?: PersonalAgentDaemonStatus;
  backgroundDaemonLoading?: boolean;
  backgroundDaemonError?: boolean;
  streamStatus?: ActivityStreamStatus;
  loading: boolean;
  agentActivityLoading: boolean;
  agentActivityError?: string | null;
  error?: string | null;
  onCreateTask: (objective: string) => Promise<boolean>;
  onCreateAndStartLocalTask?: (objective: string) => Promise<boolean>;
  localTaskModelName?: string;
  localTaskRunning?: boolean;
  onCancelLocalTask?: () => Promise<boolean>;
  onOpenChat: () => void;
  onOpenProjects?: () => void;
  onOpenTasks: () => void;
  onOpenActivity: () => void;
  onOpenInbox: () => void;
  onOpenInboxQuestion: (itemId: string) => void;
  onOpenAgents: () => void;
  onReviewInboxItem: (itemId: string) => void;
  onRetryAgentActivity: () => void;
  onRetryBackgroundDaemon?: () => void;
  onSelectTask: (taskId: string) => void;
  artifacts?: readonly ProjectArtifactMetadata[];
  artifactsLoading?: boolean;
  artifactsError?: boolean;
  onRetryArtifacts?: () => void;
  onOpenArtifact?: (id: string) => void;
  onOpenArtifacts?: () => void;
};

const activeStates = new Set(['queued', 'running', 'waiting', 'recovering']);

/** Questions are answered in the inbox. Other pending items open their review workspace. */
export function homeDecisionAction(item: ActivityInboxItem): 'answer' | 'review' {
  return item.kind === 'agent-question' && item.state === 'open' ? 'answer' : 'review';
}

/** Uses the device's local time, including its timezone and daylight-saving rules. */
export function homeGreeting(date: Date): string {
  const hour = date.getHours();
  if (!Number.isFinite(hour)) return 'Welcome.';
  if (hour < 12) return 'Good morning.';
  if (hour < 18) return 'Good afternoon.';
  return 'Good evening.';
}

function formatTime(value: string) {
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? 'Time unavailable' : time.toLocaleString();
}

function taskStateLabel(task: ActivityTask) {
  const state = (task.status ?? task.state ?? 'unknown').toLowerCase();
  if (state === 'running') return 'Working';
  if (state === 'verifying') return 'Needs review';
  if (state === 'recovering') return 'Resuming';
  if (state === 'waiting') return 'Waiting';
  return state.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
}

export function HomeWorkspace({ projectId, projectName, taskDraft, tasks, events, inboxItems, loading, error, onCreateTask, onCreateAndStartLocalTask,
  localTaskModelName, localTaskRunning = false, onCancelLocalTask, onOpenChat, onOpenProjects,
  onOpenTasks, onOpenActivity, onOpenInbox, onOpenInboxQuestion, onOpenAgents, onReviewInboxItem, onRetryAgentActivity,
  agentActivityLoading, agentActivityError, onSelectTask, backgroundDaemonStatus, backgroundDaemonLoading = false,
  backgroundDaemonError = false, onRetryBackgroundDaemon, streamStatus = 'idle', artifacts = [], artifactsLoading = false,
  artifactsError = false, onRetryArtifacts, onOpenArtifact, onOpenArtifacts }: HomeWorkspaceProps) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const activeTasks = tasks.filter(task => activeStates.has((task.status ?? task.state ?? '').toLowerCase()));
  const currentWork = currentActivityWork(activeTasks, events);
  const activeWork = currentWork.slice(0, 3);
  const pendingReviews = filterInboxItems(inboxItems, tasks, 'attention', '');
  const visibleReviews = pendingReviews.slice(0, 2);
  const recentTasks = [...tasks].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 3);
  const completedTasks = tasks.filter(task => (task.status ?? task.state ?? '').toLowerCase() === 'completed')
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 3);
  const recentEvents = [...events].sort((a, b) => b.sequence - a.sequence).slice(0, 4);
  const streamLabel = streamStatus === 'connected' ? 'Live updates connected'
    : streamStatus === 'offline' ? 'Live updates offline'
      : streamStatus === 'reconnecting' ? 'Reconnecting to live updates'
        : streamStatus === 'connecting' ? 'Connecting to live updates' : 'Live updates paused';
  const workStatus = activeTasks.some(task => (task.status ?? task.state) === 'running') ? streamStatus === 'connected' && !error ? 'ECHA is working' : 'Last reported running'
    : activeTasks.some(task => (task.status ?? task.state) === 'waiting') ? 'Work is waiting'
      : activeTasks.some(task => (task.status ?? task.state) === 'recovering') ? 'Work is resuming'
        : activeTasks.some(task => (task.status ?? task.state) === 'queued') ? 'Work is queued' : 'No active work';
  const daemonState = !backgroundDaemonStatus ? backgroundDaemonLoading ? 'checking' : 'unavailable'
      : !backgroundDaemonStatus.enabled ? 'off'
        : backgroundDaemonStatus.errorCode ? 'attention'
        : !backgroundDaemonStatus.running ? 'starting'
          : backgroundDaemonStatus.activeTaskId ? 'working' : 'ready';
  const daemonLabel = daemonState === 'checking' ? 'Checking'
    : daemonState === 'unavailable' ? 'Unavailable'
      : daemonState === 'attention' ? 'Needs attention'
        : daemonState === 'working' ? 'Working'
          : daemonState === 'ready' ? 'Ready'
            : daemonState === 'starting' ? 'Starting' : 'Off';
  const queuedTasks = backgroundDaemonStatus?.authorizedQueuedTasks ?? 0;
  const daemonDescription = daemonState === 'checking' ? 'Checking whether the local background worker is ready.'
    : daemonState === 'unavailable' ? 'ECHA could not read the background worker status.'
      : daemonState === 'attention' ? 'The background worker needs attention. Review its controls for details.'
        : daemonState === 'working'
          ? `ECHA is running an authorized task on this device${queuedTasks > 0 ? `, with ${queuedTasks} more waiting` : ''}.`
          : daemonState === 'ready'
            ? queuedTasks > 0 ? `The local worker is ready, with ${queuedTasks} authorized ${queuedTasks === 1 ? 'task' : 'tasks'} waiting.`
              : 'The local worker is running and ready for eligible authorized tasks.'
            : daemonState === 'starting'
              ? queuedTasks > 0 ? `Background work is enabled and the worker is starting, with ${queuedTasks} authorized ${queuedTasks === 1 ? 'task' : 'tasks'} waiting.`
                : 'Background work is enabled and the local worker is starting.'
              : queuedTasks > 0 ? `${queuedTasks} authorized ${queuedTasks === 1 ? 'task is' : 'tasks are'} waiting until background work is enabled.`
                : 'Background work is off. You can enable it in Personal Agents when needed.';

  return <section className="home-workspace" aria-labelledby="home-title">
    <header className="home-hero">
      <p className="home-eyebrow">YOUR PERSONAL WORKSPACE{projectName ? ` · ${projectName}` : ''}</p>
      <h1 id="home-title">{homeGreeting(now)}</h1>
      <p>What should ECHA take care of today?</p>
      <HomeTaskComposer key={projectId ?? projectName ?? ''} projectName={projectName} taskDraft={taskDraft} onCreateTask={onCreateTask}
        onCreateAndStartLocalTask={onCreateAndStartLocalTask} localTaskModelName={localTaskModelName}
        localTaskRunning={localTaskRunning} onCancelLocalTask={onCancelLocalTask} onOpenChat={onOpenChat} onOpenProjects={onOpenProjects} />
    </header>

    <section className="home-overview" aria-label="Your work at a glance">
      <button type="button" onClick={onOpenTasks}><strong>{activeTasks.length}</strong><span>Active tasks</span></button>
      <button type="button" onClick={onOpenInbox}><strong>{pendingReviews.length}</strong><span>Needs your attention</span></button>
      <button type="button" onClick={onOpenActivity}><strong>{events.length}</strong><span>Recent updates</span></button>
    </section>

    {error && <p className="home-error" role="alert">{error}</p>}
    {loading && <p className="home-loading" role="status">Loading your latest work…</p>}

    <div className="home-dashboard-grid">
      <div className="home-dashboard-main">
        <section className="home-card home-activity-card" aria-labelledby="home-activity-title">
          <HomeActivityAnnouncement key={projectId ?? projectName ?? ''} events={events} loading={loading} />
          <div className="home-card-heading"><div><p className="home-eyebrow">LIVE FROM ECHA</p><h2 id="home-activity-title">Your activity</h2></div>
            <span className={`home-live-status ${streamStatus}`} role="status" aria-live="polite"><i aria-hidden="true" />{streamLabel}</span>
            <button className="home-link" type="button" onClick={onOpenActivity}>View all activity</button></div>
          {recentEvents.length === 0 && !loading
            ? <p className="home-empty">Activity will appear here as ECHA works on your project.</p>
            : <HomeActivityList events={recentEvents} renderEvent={event => {
              const taskId = activityEventTaskId(event);
              const task = taskId ? tasks.find(item => item.id === taskId) : undefined;
              const artifactId = activityEventArtifactId(event);
              const artifact = artifactId ? artifacts.find(item => item.id === artifactId && item.projectId === projectId) : undefined;
              const description = activityEventDescription(event, tasks);
              return <>
                <span className="home-event-dot" aria-hidden="true" />
                <div><strong>{activityEventLabel(event.type, event.payload)}</strong>{description && <span className="home-event-detail">{description}</span>}
                  {task && description !== task.title && <span className="home-event-detail">Task · {task.title}</span>}
                  <time dateTime={event.createdAt}>{formatTime(event.createdAt)}</time>
                  {taskId && <button className="home-event-link" type="button" onClick={() => onSelectTask(taskId)}
                    aria-label={task ? `Open task: ${task.title}` : 'Open related task'}>Open task</button>}
                  {artifact && onOpenArtifact && <button className="home-event-link" type="button" onClick={() => onOpenArtifact(artifact.id)}
                    aria-label={`Open artifact: ${artifact.name}`}>Open artifact</button>}
                </div>
              </>;
            }} />}
        </section>

      </div>

      <aside className="home-dashboard-side" aria-label="Current work and decisions">
        <section className="home-card home-focus-card" aria-labelledby="home-agent-work-title">
          <div className="home-card-heading"><div><p className="home-eyebrow">PERSONAL AGENT</p><h2 id="home-agent-work-title">Current work</h2></div>
            <span className={`home-work-status${workStatus === 'ECHA is working' ? ' running' : ''}`} role="status" aria-live="polite">
              <i aria-hidden="true" />{workStatus}
            </span>
            <button className="home-link" type="button" onClick={onOpenTasks}>All tasks</button></div>
          <p className="home-focus-summary">{activeTasks.length} active {activeTasks.length === 1 ? 'task' : 'tasks'}</p>
          {activeWork.length === 0 && !loading
            ? <div className="home-focus-empty"><p>No tasks are active right now.</p>
                <button className="home-inline-action" type="button" onClick={onOpenAgents}>Open personal agents</button></div>
            : <ul className="home-active-work-list">{activeWork.map(({ task, update }) => <li key={task.id}>
                <div className="home-active-work-top"><span className="home-agent-name">{task.agentName ?? 'ECHA task'}</span>
                  <span className={`home-task-state ${task.status ?? task.state ?? 'queued'}`}>{taskStateLabel(task)}</span></div>
                <strong>{task.title}</strong>
                {update && <span className="home-current-update">Latest update · {update}</span>}
                <div className="home-active-work-bottom"><time dateTime={task.updatedAt}>Updated {formatTime(task.updatedAt)}</time>
                  <button type="button" aria-label={`Open task: ${task.title}`} onClick={() => onSelectTask(task.id)}>Open task</button></div>
              </li>)}</ul>}
          {currentWork.length > activeWork.length && <button className="home-inline-action" type="button" onClick={onOpenTasks}>
            View all {currentWork.length} current tasks</button>}
          {agentActivityLoading && <p className="home-inline-status" role="status">Refreshing personal-agent details…</p>}
          {agentActivityError && <p className="home-agent-error" role="alert">Personal-agent labels could not be loaded.
            <button className="home-inline-action" type="button" onClick={onRetryAgentActivity}>Retry</button></p>}
        </section>

        <section className="home-card home-background-card" aria-labelledby="home-background-title">
          <div className="home-card-heading"><div><p className="home-eyebrow">BACKGROUND AGENT</p><h2 id="home-background-title">Background status</h2></div>
            <span className={`home-daemon-status ${daemonState}`} role="status" aria-live="polite"><i aria-hidden="true" />{daemonLabel}</span></div>
          <p className="home-daemon-description">{daemonDescription}</p>
          {backgroundDaemonError && onRetryBackgroundDaemon && <p className="home-agent-error" role="alert">
            {backgroundDaemonStatus ? 'Status could not be refreshed. Showing the latest saved status.' : 'Status could not be refreshed.'}{' '}
            <button className="home-inline-action" type="button" onClick={onRetryBackgroundDaemon}>Retry</button>
          </p>}
          <button className="home-link home-daemon-manage" type="button" onClick={onOpenAgents}>Manage personal agents</button>
        </section>

        <section className="home-card home-focus-card" aria-labelledby="home-review-title">
          <div className="home-card-heading"><div><p className="home-eyebrow">YOUR DECISIONS</p><h2 id="home-review-title">Needs your attention</h2></div>
            <span className="home-review-count" aria-label={`${pendingReviews.length} items need your attention`}>{pendingReviews.length}</span>
            <button className="home-link" type="button" onClick={onOpenInbox}>Inbox</button></div>
          {pendingReviews.length === 0 && !loading
            ? <p className="home-focus-empty">No decisions are waiting. ECHA will bring review work here.</p>
            : <ul className="home-review-list">{visibleReviews.map(item => <li key={item.id}>
                <div><strong>{item.title}</strong>{item.description && <span>{item.description}</span>}
                  {homeDecisionAction(item) === 'answer' && item.question && <span>{item.question}</span>}
                  <time dateTime={item.createdAt}>{formatTime(item.createdAt)}</time></div>
              {homeDecisionAction(item) === 'answer'
                ? <button className="home-review-action" type="button" onClick={() => onOpenInboxQuestion(item.id)} aria-label={`Open inbox to answer: ${item.title}`}>Answer in inbox</button>
                : <button className="home-review-action" type="button" onClick={() => onReviewInboxItem(item.id)} aria-label={`Open review for ${item.title}`}>Review</button>}
              </li>)}</ul>}
        </section>
      </aside>
    </div>

    {completedTasks.length > 0 && <section className="home-card home-completed-card" aria-labelledby="home-completed-title">
      <div className="home-card-heading"><div><p className="home-eyebrow">RECENT RESULTS</p><h2 id="home-completed-title">Completed work</h2></div>
        <button className="home-link" type="button" onClick={onOpenTasks}>All tasks</button></div>
      <ul className="home-task-list">{completedTasks.map(task => <li key={task.id}>
        <button type="button" onClick={() => onSelectTask(task.id)}>
          <span className="home-task-state completed">Completed</span><strong>{task.title}</strong>
          <time dateTime={task.updatedAt}>Updated {formatTime(task.updatedAt)}</time>
        </button>
      </li>)}</ul>
    </section>}
    {onRetryArtifacts && onOpenArtifact && onOpenArtifacts && <HomeRecentArtifacts projectId={projectId} artifacts={artifacts}
      loading={artifactsLoading} error={artifactsError} onRetry={onRetryArtifacts} onOpen={onOpenArtifact} onOpenAll={onOpenArtifacts} />}
    <section className="home-card home-recent-tasks-card" aria-labelledby="home-tasks-title">
      <div className="home-card-heading"><div><p className="home-eyebrow">RECENT WORK</p><h2 id="home-tasks-title">Tasks</h2></div>
        <button className="home-link" type="button" onClick={onOpenTasks}>View all tasks</button></div>
      {recentTasks.length === 0 && !loading
        ? <p className="home-empty">No tasks yet. Add one above or open a conversation.</p>
        : <ul className="home-task-list">{recentTasks.map(task => <li key={task.id}>
          <button type="button" onClick={() => onSelectTask(task.id)}>
            <span className={`home-task-state ${task.status ?? task.state ?? 'queued'}`}>{taskStateLabel(task)}</span>
            <strong>{task.title}</strong><time dateTime={task.updatedAt}>{formatTime(task.updatedAt)}</time>
          </button>
        </li>)}</ul>}
    </section>
  </section>;
}
