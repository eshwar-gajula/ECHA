import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { CodexAppServerStatus, CodexEngineeringStatus, Task } from '../api';
import type { ActivityEvent, ActivityTask } from './activity-center';
import { activityEventDescription, activityEventLabel } from './activity-events';
import { clampTaskRailPercent, DEFAULT_TASK_RAIL_PERCENT, MAX_TASK_RAIL_PERCENT, MIN_TASK_RAIL_PERCENT,
  readTaskRailPercent, saveTaskRailPercent, taskRailKeyboardPercent } from './developer-panel-layout';

export type DeveloperWorkspaceProps = {
  projectId: string | null;
  projectName: string | null;
  tasks: readonly Task[];
  selectedTaskId: string | null;
  onSelectTask: (taskId: string) => void;
  selectedTaskDetail?: ReactNode;
  events: readonly ActivityEvent[];
  codexEngineeringStatus: CodexEngineeringStatus | null;
  codexEngineeringStatusLoading?: boolean;
  codexEngineeringStatusError?: string | null;
  codexReadiness: CodexAppServerStatus | null;
  codexChecking?: boolean;
  onProbeCodexWithoutTask: () => void | Promise<void>;
  terminalPanel?: ReactNode;
  patchReviewPanel?: ReactNode;
  filePanel?: ReactNode;
  remotePanel?: ReactNode;
  loading?: boolean;
  error?: string | null;
  onRetryTasks: () => void | Promise<void>;
};

function taskStateLabel(state: Task['state']): string {
  const labels: Record<Task['state'], string> = {
    queued: 'Queued', paused: 'Paused', running: 'Working', waiting: 'Waiting',
    verifying: 'Needs review', completed: 'Completed', failed: 'Failed',
    blocked: 'Blocked', cancelled: 'Cancelled', recovering: 'Recovering'
  };
  return labels[state];
}

function dateLabel(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Time unavailable' : date.toLocaleString();
}

function EngineeringReadinessCard({ status, loading, error }: {
  status: CodexEngineeringStatus | null;
  loading: boolean;
  error: string | null;
}) {
  const available = !loading && !error && status?.available === true;
  const unavailable = !loading && !error && status?.available === false;
  const unverified = !loading && !error && status === null;
  const state = loading ? 'checking' : available ? 'available' : unavailable || error ? 'unavailable' : 'unknown';
  const title = loading ? 'Checking execution requirements'
    : error ? 'Execution readiness could not be verified'
      : available ? 'Codex engineering execution is configured'
        : unavailable ? 'Codex engineering execution is unavailable' : 'Execution availability is unverified';
  const reason = error ?? (status?.available === false ? status.reason : null);
  const description = loading
    ? 'ECHA is checking its verified engineering execution configuration. Availability is not assumed while this check is pending.'
    : error
      ? 'ECHA could not confirm that Codex engineering can run. Execution remains unavailable until the status can be verified.'
      : available
        ? 'The application reports a configured Codex engineering runner. Task-level privacy, workspace, and authorization requirements still apply.'
        : unavailable
          ? 'ECHA keeps Codex engineering execution unavailable until its isolated runner requirements are verified.'
          : unverified
            ? 'No engineering status has been received. ECHA does not assume Codex execution is available until it is verified.'
            : 'ECHA keeps Codex engineering execution unavailable until its isolated runner requirements are verified.';

  return <section className="developer-engineering-readiness" aria-labelledby="developer-engineering-readiness-title">
    <div className="developer-readiness-copy">
      <span className={'developer-state-mark ' + state} aria-hidden="true" />
      <div>
        <p className="developer-eyebrow">ENGINEERING EXECUTION</p>
        <h2 id="developer-engineering-readiness-title">Codex execution readiness</h2>
        <p className="developer-readiness-status" role="status" aria-live="polite">{title}</p>
        <p className="developer-muted">{description}</p>
        {reason && <p className="developer-readiness-reason">Reason: <code>{reason}</code></p>}
      </div>
    </div>
  </section>;
}

function ConnectionProbeCard({ status, checking, onProbe }: {
  status: CodexAppServerStatus | null;
  checking: boolean;
  onProbe: () => void | Promise<void>;
}) {
  const available = status?.available === true;
  const unavailable = status?.available === false;
  const state = checking ? 'checking' : available ? 'available' : unavailable ? 'unavailable' : 'unknown';
  const title = checking ? 'Checking the App Server connection'
    : available ? 'Connection probe succeeded'
      : unavailable ? 'Connection probe reports unavailable' : 'Connection not checked';
  const description = checking
    ? 'Checking the local Codex App Server. This check starts no task or model inference.'
    : available
      ? 'The no-task connection probe reached the local Codex App Server' + (status.version ? ' · ' + status.version : '') + '. This does not establish engineering execution readiness.'
      : unavailable
        ? 'The local Codex App Server connection probe reports it is unavailable: ' + status.reason
        : 'The connection has not been checked. This probe starts no task or model inference.';

  return <section className="developer-connection-probe" aria-labelledby="developer-codex-title">
    <div className="developer-readiness-copy">
      <span className={'developer-state-mark ' + state} aria-hidden="true" />
      <div>
        <p className="developer-eyebrow">CONNECTION CHECK</p>
        <h2 id="developer-codex-title">Codex App Server</h2>
        <p className="developer-readiness-status" role="status" aria-live="polite">{title}</p>
        <p className="developer-muted">{description}</p>
      </div>
    </div>
    <button className="developer-secondary-button" type="button" onClick={() => void onProbe()} disabled={checking}
      aria-describedby="developer-probe-note" aria-busy={checking}>
      {checking ? 'Checking…' : 'Check connection'}
    </button>
    <p className="developer-probe-note" id="developer-probe-note">No task or model inference is started by this connection check.</p>
  </section>;
}

export function ResizableDeveloperGrid({ children }: { children: ReactNode }) {
  const [taskRailPercent, setTaskRailPercent] = useState(() => {
    try { return typeof window === 'undefined' ? DEFAULT_TASK_RAIL_PERCENT : readTaskRailPercent(window.localStorage); }
    catch { return DEFAULT_TASK_RAIL_PERCENT; }
  });
  const grid = useRef<HTMLDivElement>(null);
  const resizingPointer = useRef<number | null>(null);
  useEffect(() => {
    try { saveTaskRailPercent(window.localStorage, taskRailPercent); } catch { /* Storage may be disabled. */ }
  }, [taskRailPercent]);
  return <div className="developer-grid" ref={grid} style={{ '--task-rail-width': `${taskRailPercent}%` } as CSSProperties}>
    <div className="developer-panel-resizer" role="separator" tabIndex={0} aria-label="Resize task list"
      aria-orientation="vertical" aria-valuemin={MIN_TASK_RAIL_PERCENT} aria-valuemax={MAX_TASK_RAIL_PERCENT}
      aria-valuenow={taskRailPercent} aria-valuetext={`${taskRailPercent}% task list width`}
      title="Drag or use arrow keys to resize the task list"
      onKeyDown={event => {
        const next = taskRailKeyboardPercent(taskRailPercent, event.key, event.shiftKey);
        if (next !== null) { event.preventDefault(); setTaskRailPercent(next); }
      }}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        resizingPointer.current = event.pointerId;
        event.currentTarget.focus();
      }}
      onPointerMove={event => {
        if (resizingPointer.current !== event.pointerId || !grid.current) return;
        const bounds = grid.current.getBoundingClientRect();
        if (bounds.width > 24) setTaskRailPercent(clampTaskRailPercent((event.clientX - bounds.left - 12) / (bounds.width - 24) * 100));
      }}
      onLostPointerCapture={event => { if (resizingPointer.current === event.pointerId) resizingPointer.current = null; }}>
      <span aria-hidden="true" />
    </div>
    {children}
  </div>;
}

export function DeveloperWorkspace({
  projectId, projectName, tasks, selectedTaskId, onSelectTask, selectedTaskDetail, events,
  codexEngineeringStatus, codexEngineeringStatusLoading = false, codexEngineeringStatusError = null, codexReadiness,
  codexChecking = false, onProbeCodexWithoutTask, terminalPanel, patchReviewPanel, filePanel, remotePanel, loading = false, error = null,
  onRetryTasks
}: DeveloperWorkspaceProps) {
  const hasProject = Boolean(projectId?.trim() && projectName?.trim());
  const projectTasks = hasProject ? tasks.filter(task => task.projectId === projectId) : [];
  const orderedTasks = [...projectTasks].sort((left, right) =>
    Date.parse(right.updatedAt) - Date.parse(left.updatedAt) || left.id.localeCompare(right.id));
  const selectedTask = orderedTasks.find(task => task.id === selectedTaskId) ?? null;
  const activityTasks: ActivityTask[] = orderedTasks.map(task => ({
    id: task.id, title: task.objective, state: task.state, status: task.state, updatedAt: task.updatedAt
  }));
  const safeEvents = hasProject
    ? [...new Map(events.map(event => [event.id, event])).values()].sort((left, right) => right.sequence - left.sequence).slice(0, 8)
    : [];

  return <section className="developer-workspace" aria-labelledby="developer-title">
    <header className="developer-header">
      <div>
        <p className="developer-eyebrow">PROJECT ENGINEERING</p>
        <h1 id="developer-title">Developer</h1>
        <p>Inspect task evidence, review changes, and follow engineering activity.</p>
      </div>
      <p className="developer-project" aria-label={hasProject ? 'Current project: ' + projectName : 'No project selected'}>
        <span aria-hidden="true">Project</span><strong>{hasProject ? projectName : 'Choose a project'}</strong>
      </p>
    </header>

    <EngineeringReadinessCard status={codexEngineeringStatus} loading={codexEngineeringStatusLoading}
      error={codexEngineeringStatusError} />
    <ConnectionProbeCard status={codexReadiness} checking={codexChecking} onProbe={onProbeCodexWithoutTask} />
    {error && <p className="developer-error" role="alert">{error}</p>}

    {!hasProject ? <section className="developer-empty" aria-labelledby="developer-no-project-title">
      <h2 id="developer-no-project-title">Choose a project to begin</h2>
      <p>Engineering tasks and activity are scoped to the selected project.</p>
    </section> : <ResizableDeveloperGrid>
      <section className="developer-task-rail" aria-labelledby="developer-tasks-title">
        <div className="developer-section-heading">
          <div><p className="developer-eyebrow">PROJECT WORK</p><h2 id="developer-tasks-title">Tasks</h2></div>
          <span className="developer-task-count">{loading ? '…' : orderedTasks.length}</span>
        </div>
        {loading ? <div className="developer-task-skeleton" role="status" aria-busy="true" aria-label="Loading project tasks">
          <span /><span /><span />
        </div> : error && orderedTasks.length === 0
          ? <p className="developer-empty-copy">No task list is available because the latest request failed.</p>
          : orderedTasks.length === 0
            ? <p className="developer-empty-copy">No engineering tasks yet. Tasks created for this project will appear here.</p>
            : <>{error && <p className="developer-stale-tasks-note">The task list could not be refreshed. Showing the last available task data.</p>}
              <ul className="developer-task-list">{orderedTasks.map(task => <li key={task.id}>
              <button type="button" className="developer-task-button" data-task-id={task.id}
                aria-pressed={task.id === selectedTaskId} aria-controls="developer-selected-task"
                onClick={() => onSelectTask(task.id)}>
                <span className={'developer-task-state ' + task.state}>{taskStateLabel(task.state)}</span>
                <strong>{task.objective}</strong>
                <time dateTime={task.updatedAt}>{dateLabel(task.updatedAt)}</time>
              </button>
            </li>)}</ul></>}
        {error && <button type="button" className="developer-retry-button" onClick={() => void onRetryTasks()}
          disabled={loading} aria-busy={loading}>Retry loading project tasks</button>}
      </section>

      <div className="developer-work-column">
        <section className="developer-task-detail" id="developer-selected-task" aria-labelledby="developer-detail-title">
          {selectedTask ? <>
            <div className="developer-section-heading">
              <div><p className="developer-eyebrow">SELECTED TASK</p><h2 id="developer-detail-title">{selectedTask.objective}</h2></div>
              <span className={'developer-task-state ' + selectedTask.state}>{taskStateLabel(selectedTask.state)}</span>
            </div>
            {selectedTaskDetail ?? <p className="developer-empty-copy">Task detail is not available.</p>}
          </> : <>
            <p className="developer-eyebrow">TASK INSPECTOR</p>
            <h2 id="developer-detail-title">Select a task</h2>
            <p className="developer-muted">{orderedTasks.length > 0
              ? 'Choose a project task to inspect its plan, evidence, tool effects, and proposed changes.'
              : 'Task plans, evidence, and review controls will appear here when this project has work.'}</p>
          </>}
        </section>

        {filePanel && <div className="developer-files-integrated">{filePanel}</div>}
        {remotePanel}
        {terminalPanel && <section className="developer-integrated-panel" aria-labelledby="developer-terminal-title">
          <p className="developer-eyebrow">AUTHORIZED PROJECT SESSION</p><h2 id="developer-terminal-title">Terminal</h2>
          {terminalPanel}
        </section>}
        {patchReviewPanel && <section className="developer-integrated-panel" aria-labelledby="developer-patch-title">
          <p className="developer-eyebrow">REVIEW BEFORE APPLYING</p><h2 id="developer-patch-title">Proposed changes</h2>
          {patchReviewPanel}
        </section>}
      </div>

      <section className="developer-activity" aria-labelledby="developer-activity-title">
        <div className="developer-section-heading">
          <div><p className="developer-eyebrow">PROJECT HISTORY</p><h2 id="developer-activity-title">Recent engineering activity</h2></div>
          <span className="developer-muted">{safeEvents.length} shown</span>
        </div>
        {safeEvents.length === 0 ? <p className="developer-empty-copy">Project activity appears here as ECHA records work.</p>
          : <ol className="developer-event-list">{safeEvents.map(event => {
            const label = activityEventLabel(event.type, event.payload);
            const description = activityEventDescription(event, activityTasks);
            return <li key={event.id}>
              <span className="developer-event-dot" aria-hidden="true" />
              <div><strong>{label}</strong>{description && <p>{description}</p>}
                <time dateTime={event.createdAt}>{dateLabel(event.createdAt)}</time></div>
            </li>;
          })}</ol>}
      </section>
    </ResizableDeveloperGrid>}
  </section>;
}
