import type { ActivityEvent, ActivityTask } from './activity-center';

function payloadRecord(event: ActivityEvent): Record<string, unknown> | null {
  return event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
    ? event.payload as Record<string, unknown> : null;
}

/** Only published artifact event contracts may link to a current artifact. */
export function activityEventArtifactId(event: ActivityEvent): string | null {
  if (event.type !== 'artifact.created' && event.type !== 'artifact.updated') return null;
  const id = payloadRecord(event)?.id;
  return typeof id === 'string' && id.length === 36 && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(id) ? id : null;
}

function safeScheduleTime(value: unknown, timeZoneValue: unknown): string | null {
  if (typeof value !== 'string') return null;
  const isLocalWallClock = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value);
  const instant = Date.parse(isLocalWallClock ? `${value}:00.000Z` : value);
  if (!Number.isFinite(instant)) return null;
  const timeZone = typeof timeZoneValue === 'string' && timeZoneValue.length <= 128 &&
    !/[\u0000-\u0020\u007f]/u.test(timeZoneValue) ? timeZoneValue : undefined;
  try {
    const display = new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium', timeStyle: 'short', timeZone: isLocalWallClock ? 'UTC' : timeZone
    }).format(instant);
    return `${display}${timeZone ? ` (${timeZone})` : ''}`;
  } catch {
    return new Date(instant).toLocaleString();
  }
}

function scheduleCadence(payload: Record<string, unknown>): string {
  if (payload.recurring !== true) return 'One-time';
  const recurrence = payload.recurrence && typeof payload.recurrence === 'object' && !Array.isArray(payload.recurrence)
    ? payload.recurrence as Record<string, unknown> : null;
  if (recurrence?.frequency === 'daily') return 'Recurring daily';
  if (recurrence?.frequency === 'weekly') return 'Recurring weekly';
  return 'Recurring';
}

function safeToolName(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 120 && /^[A-Za-z0-9][A-Za-z0-9_.:/-]*$/.test(value) ? value : null;
}

/** Read only task identifiers from event types whose contracts define them. */
export function activityEventTaskId(event: ActivityEvent): string | null {
  const payload = payloadRecord(event);
  if (!payload) return null;
  const keys = event.type === 'personal-agent.task-linked' || event.type === 'conversation.task-linked' ||
    event.type === 'browser.access-enabled' || event.type === 'browser.page-opened' || event.type === 'browser.page-read' || event.type === 'browser.accessibility-read' ||
    event.type === 'browser.child-frames-listed' || event.type === 'browser.child-frame-read' ||
    event.type === 'browser.open-shadow-observation' || event.type === 'browser.open-shadow-read' ||
    event.type === 'browser.javascript-dialog' || event.type === 'browser.session-lost' ||
    event.type === 'browser.screenshot-consent' || event.type === 'browser.screenshot-captured' || event.type === 'browser.screenshot-analysis' ||
    event.type === 'browser.form-approved' || event.type === 'browser.form-submitted' ||
    event.type === 'browser.file-upload-approved' || event.type === 'browser.file-uploaded' ||
    event.type === 'browser.file-download-approved' || event.type === 'browser.file-downloaded' ||
    event.type === 'browser.link-approved' || event.type === 'browser.link-navigated' ||
    event.type === 'personal-agent.background-started' || event.type === 'personal-agent.background-stopped' ||
    event.type === 'personal-agent.background-authorized' || event.type === 'personal-agent.background-revoked' ||
    event.type === 'personal-agent.schedule-promoted' || event.type === 'personal-agent.trigger-fired' ||
    event.type === 'personal-agent.trigger-notification' || event.type === 'tool.claimed' ||
    event.type === 'tool.outbox-enqueued' || event.type === 'tool.outbox-dispatching' || event.type === 'tool.finished' ||
    event.type === 'tool.uncertain' || event.type === 'mcp.progress' || event.type === 'workspace.cleanup-uncertain' ||
    ['task.workspace-verification-attested', 'approval.granted', 'approval.revoked', 'approval.requested', 'approval.denied', 'patch.proposed', 'patch.approved',
      'patch.applied', 'patch.rejected', 'patch.reconciled', 'workspace.verification-evidence', 'workspace.review-acknowledged'].includes(event.type)
    ? ['taskId'] : event.type.startsWith('task.') ? ['taskId', 'childTaskId', 'id'] : [];
  if (event.type === 'agent.assignment-created' || event.type === 'agent.supervisor-child-started' ||
      event.type === 'agent.supervisor-child-finished' || event.type === 'agent.supervisor-child-blocked' ||
      event.type === 'agent.supervisor-child-retry-created') keys.push('childTaskId');
  if (event.type === 'agent.supervisor-run-queued' || event.type === 'agent.supervisor-run-started' ||
      event.type === 'agent.supervisor-run-needs-review' || event.type === 'agent.supervisor-run-completed' ||
      event.type === 'agent.supervisor-run-cancelled' || event.type === 'agent.supervisor-run-recovered' ||
      event.type === 'agent.supervisor-run-deadline-exceeded' || event.type === 'agent.supervisor-parent-recovery-approved' ||
      event.type === 'agent.supervisor-parent-recovery-consumed' || event.type === 'agent.supervisor-synthesis-prepared' ||
      event.type === 'agent.supervisor-synthesis-ready' || event.type === 'agent.supervisor-synthesis-consumed') keys.push('parentTaskId');
  for (const key of keys) {
    const candidate = payload[key];
    if (typeof candidate === 'string' && candidate.length > 0 && candidate.length <= 128 && !/[\u0000-\u001f\u007f]/u.test(candidate)) {
      return candidate;
    }
  }
  return null;
}

/** Build a short, user-facing description from allow-listed fields; never dump raw event payloads. */
export function activityEventDescription(event: ActivityEvent, tasks: readonly ActivityTask[]): string | null {
  const payload = payloadRecord(event);
  if (!payload) return null;
  const knowledgeRefresh: Record<string, string> = {
    'knowledge.refresh-enabled': 'Background scanning was approved for the selected local folder',
    'knowledge.refresh-disabled': 'Background scanning was turned off for this project',
    'knowledge.refresh-root-revoked': 'The approved folder changed or became unavailable. Review the folder before enabling scanning again.',
    'knowledge.refresh-retrying': 'The local knowledge scan could not finish. ECHA will retry with a delay.',
    'knowledge.refresh-recovered': 'The local knowledge scan resumed successfully',
    'knowledge.refresh-ready': 'The first local knowledge scan completed successfully'
  };
  if (Object.hasOwn(knowledgeRefresh, event.type)) return knowledgeRefresh[event.type] ?? null;
  if (event.type === 'mcp.progress') {
    const { progress, total } = payload;
    if (typeof progress !== 'number' || !Number.isFinite(progress) || progress < 0 || progress > 1e12) return null;
    return typeof total === 'number' && Number.isFinite(total) && total >= progress && total <= 1e12
      ? `Connected tool progress ${progress} of ${total}` : `Connected tool progress ${progress}`;
  }
  if (['remote.queued', 'remote.leased', 'remote.completed', 'remote.review', 'remote.cancelled', 'remote.forgotten', 'remote.worker-revoked'].includes(event.type)) {
    return ({ 'remote.queued': 'A remote job was queued', 'remote.leased': 'A worker accepted a remote job',
      'remote.completed': 'A remote job completed', 'remote.review': 'A remote job needs review',
      'remote.cancelled': 'A remote job was cancelled', 'remote.forgotten': 'Remote job text was forgotten', 'remote.worker-revoked': 'Remote worker access was revoked' } as Record<string, string>)[event.type] ?? null;
  }
  if (event.type === 'workspace.cleanup-uncertain') {
    const name = payload.containerName;
    return typeof name === 'string' && /^echa-test-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(name)
      ? `Container cleanup could not be confirmed. Inspect ${name} before running tests again.`
      : 'Container cleanup could not be confirmed. Inspect ECHA test containers before running tests again.';
  }
  if (event.type === 'task.execution-bound') {
    if (payload.location !== 'local' || !['native', 'codex-app-server'].includes(String(payload.engine)) ||
        !['local-only', 'cloud-assisted'].includes(String(payload.privacy))) return null;
    return `Local workspace · ${payload.engine === 'native' ? 'ECHA worker' : 'Codex App Server'} · ${payload.privacy === 'local-only' ? 'Local-only' : 'Cloud-assisted'}`;
  }
  if (event.type === 'artifact.created') return 'Saved an ECHA answer as a project artifact';
  if (event.type === 'artifact.updated') return 'Saved a new artifact revision';
  if (event.type === 'artifact.deleted') return 'Removed a saved project artifact';
  if (event.type === 'image-asset.created') return 'Saved an image to the project library';
  if (event.type === 'image-asset.deleted') return 'Removed an image from the project library';
  if (event.type === 'terminal.session-started') return 'Started an authorized terminal session';
  if (event.type === 'terminal.session-stopped') return 'Stopped the terminal session';
  if (event.type === 'terminal.completed') {
    if (payload.terminationUncertain === true || payload.outcome === 'uncertain') return 'Terminal termination could not be confirmed. Check for remaining processes before retrying';
    if (payload.cancelled === true) return 'The terminal task was cancelled';
    if (payload.timedOut === true) return 'The terminal task reached its time limit';
    if (payload.exitCode === 0) return 'The terminal task finished successfully';
    if (typeof payload.exitCode === 'number' && Number.isSafeInteger(payload.exitCode) && payload.exitCode >= -255 && payload.exitCode <= 255) {
      return `The terminal task exited with code ${payload.exitCode}`;
    }
    return 'The terminal result was recorded';
  }
  if (event.type === 'mcp.tool-call') {
    const name = safeToolName(payload.name);
    return `${name ? `${name} · ` : ''}${payload.outcome === 'succeeded' ? 'Connected tool completed' : 'Connected tool failed'}`;
  }
  if (event.type === 'plugin.tool-call') {
    const name = safeToolName(payload.toolName);
    return `${name ? `${name} · ` : ''}${payload.outcome === 'succeeded' ? 'Plugin tool completed' : 'Plugin tool failed'}`;
  }
  if (event.type === 'computer.uia-action') {
    const actions: Record<string, string> = { 'set-value': 'Updated a desktop control', invoke: 'Activated a desktop control' };
    const outcomes: Record<string, string> = {
      approved: 'was approved', revoked: 'was blocked after access was revoked', succeeded: 'completed', failed: 'failed',
      'outcome-unknown': 'needs an outcome check', cancelled: 'was cancelled'
    };
    const action = typeof payload.action === 'string' ? actions[payload.action] : undefined;
    const outcome = typeof payload.outcome === 'string' ? outcomes[payload.outcome] : undefined;
    return action && outcome ? `${action} ${outcome}` : 'A desktop action result was recorded';
  }
  if (event.type === 'browser.access-enabled') return 'The user approved one local page in an isolated browser';
  if (event.type === 'browser.page-opened') {
    const outcomes: Record<string, string> = { succeeded: 'The approved local page opened', failed: 'The approved local page could not be opened', cancelled: 'Opening the approved local page was cancelled' };
    return typeof payload.outcome === 'string' ? outcomes[payload.outcome] ?? 'A local browser result was recorded' : 'A local browser result was recorded';
  }
  if (event.type === 'browser.session-lost') {
    return 'The isolated local browser became unavailable. ECHA interrupted this task; review any in-flight action before retrying.';
  }
  if (event.type === 'browser.page-read') {
    const outcomes: Record<string, string> = { succeeded: 'Read the approved local page', failed: 'Could not read the approved local page', cancelled: 'Reading the approved local page was cancelled' };
    return typeof payload.outcome === 'string' ? outcomes[payload.outcome] ?? 'A local browser result was recorded' : 'A local browser result was recorded';
  }
  if (event.type === 'browser.accessibility-read') {
    const outcomes: Record<string, string> = { succeeded: 'Read an accessibility summary from the approved local page', failed: 'Could not read the local page accessibility summary', cancelled: 'Reading the local page accessibility summary was cancelled' };
    return typeof payload.outcome === 'string' ? outcomes[payload.outcome] ?? 'A local browser result was recorded' : 'A local browser result was recorded';
  }
  if (event.type === 'browser.child-frames-listed') {
    const outcomes: Record<string, string> = { succeeded: 'Found bounded same-origin page frames', failed: 'Could not inspect page frames', cancelled: 'Frame inspection was cancelled' };
    return typeof payload.outcome === 'string' ? outcomes[payload.outcome] ?? 'A local browser result was recorded' : 'A local browser result was recorded';
  }
  if (event.type === 'browser.child-frame-read') {
    const outcomes: Record<string, string> = { succeeded: 'Read a same-origin page frame', failed: 'Could not read the page frame', cancelled: 'Frame reading was cancelled' };
    return typeof payload.outcome === 'string' ? outcomes[payload.outcome] ?? 'A local browser result was recorded' : 'A local browser result was recorded';
  }
  if (event.type === 'browser.open-shadow-observation' || event.type === 'browser.open-shadow-read') {
    const action = event.type === 'browser.open-shadow-observation' ? 'Open shadow element observed' : 'Open shadow observation rechecked';
    const outcomes: Record<string, string> = { succeeded: action, failed: `${action} but needs a fresh observation`, cancelled: `${action} was cancelled` };
    return typeof payload.outcome === 'string' ? outcomes[payload.outcome] ?? 'Open shadow inspection status was recorded' : 'Open shadow inspection status was recorded';
  }
  if (event.type === 'browser.javascript-dialog') {
    const types: Record<string, string> = {
      alert: 'alert', confirm: 'confirmation', prompt: 'prompt', beforeunload: 'leave-page confirmation', unknown: 'unrecognized'
    };
    const dialog = typeof payload.dialogType === 'string' ? types[payload.dialogType] : undefined;
    const article = dialog === 'unrecognized' ? 'an' : 'a';
    if (payload.outcome === 'succeeded') return dialog
      ? `A page opened ${article} ${dialog} dialog. ECHA dismissed it and stopped the browser task.`
      : 'A page opened a dialog. ECHA dismissed it and stopped the browser task.';
    if (payload.outcome === 'failed') return dialog
      ? `A page opened ${article} ${dialog} dialog. ECHA stopped the browser task because it could not safely dismiss the dialog.`
      : 'A page opened a dialog. ECHA stopped the browser task because it could not safely dismiss the dialog.';
    return 'A page dialog stopped the browser task';
  }
  if (event.type === 'browser.screenshot-consent') return 'The user approved local screenshot analysis for this task';
  if (event.type === 'browser.screenshot-captured') {
    const outcomes: Record<string, string> = { succeeded: 'Captured a bounded screenshot of the approved local page', failed: 'Could not capture the approved local page screenshot', cancelled: 'Local page screenshot capture was cancelled' };
    return typeof payload.outcome === 'string' ? outcomes[payload.outcome] ?? 'Local screenshot capture status was recorded' : 'Local screenshot capture status was recorded';
  }
  if (event.type === 'browser.screenshot-analysis') {
    const outcomes: Record<string, string> = { succeeded: 'Analyzed the approved screenshot with local vision', failed: 'Local screenshot analysis could not be completed', cancelled: 'Local screenshot analysis was cancelled' };
    return typeof payload.outcome === 'string' ? outcomes[payload.outcome] ?? 'Local screenshot analysis status was recorded' : 'Local screenshot analysis status was recorded';
  }
  if (event.type === 'browser.form-approved') return 'The user approved one exact local form submission';
  if (event.type === 'browser.form-submitted') {
    const outcomes: Record<string, string> = { succeeded: 'Submitted the approved local form', failed: 'The approved local form could not be submitted', cancelled: 'The approved local form submission was cancelled', uncertain: 'The approved form may have been submitted; check its result before retrying' };
    return typeof payload.outcome === 'string' ? outcomes[payload.outcome] ?? 'A local form result was recorded' : 'A local form result was recorded';
  }
  if (event.type === 'browser.file-upload-approved') return 'The user approved one exact local file upload';
  if (event.type === 'browser.file-uploaded') {
    const outcomes: Record<string, string> = { succeeded: 'Uploaded the reviewed file to the local page', failed: 'The reviewed local file upload could not be completed', cancelled: 'The reviewed local file upload was cancelled', uncertain: 'The file may have been uploaded; check the result before retrying' };
    return typeof payload.outcome === 'string' ? outcomes[payload.outcome] ?? 'A local file upload result was recorded' : 'A local file upload result was recorded';
  }
  if (event.type === 'browser.file-download-approved') return 'The user approved one exact local file download';
  if (event.type === 'browser.file-downloaded') {
    const outcomes: Record<string, string> = { succeeded: 'Prepared the reviewed local file for the user', failed: 'The reviewed local file could not be prepared',
      cancelled: 'The reviewed local file download was cancelled', uncertain: 'The local file download outcome is uncertain; review before trying again' };
    return typeof payload.outcome === 'string' ? outcomes[payload.outcome] ?? 'A local file download result was recorded' : 'A local file download result was recorded';
  }
  if (event.type === 'browser.link-approved') return 'The user approved one exact same-origin link destination';
  if (event.type === 'browser.link-navigated') {
    const outcomes: Record<string, string> = {
      succeeded: 'Opened the reviewed same-origin link destination',
      failed: 'Could not open the reviewed same-origin link destination',
      cancelled: 'Navigation to the reviewed link was cancelled',
      uncertain: 'The reviewed link may have opened; inspect the current page before trying again'
    };
    return typeof payload.outcome === 'string' ? outcomes[payload.outcome] ?? 'A local link navigation result was recorded'
      : 'A local link navigation result was recorded';
  }
  if (event.type === 'patch.applied') return 'Applied a project change after approval';
  if (event.type === 'patch.rejected') return 'Rejected a proposed project change without modifying files';
  if (event.type === 'task.question-created') return 'ECHA paused this task and is waiting for your answer';
  if (event.type === 'task.question-answered') return 'Your answer was saved for this task';
  if (event.type === 'task.question-dismissed') return 'The clarification question was dismissed and the task remains stopped';
  if (event.type === 'task.human-reviewed') {
    if (payload.reviewMode !== 'personal-agent-report') return 'A task review decision was recorded';
    return payload.decision === 'accept' ? 'Approved a personal-agent report after review'
      : payload.decision === 'reject' ? 'Declined a personal-agent report; the task remains blocked'
        : 'A personal-agent report review was recorded';
  }
  const taskId = activityEventTaskId(event);
  const task = taskId ? tasks.find(item => item.id === taskId) : undefined;
  if (event.type === 'task.transitioned' && typeof payload.from === 'string' && typeof payload.to === 'string') {
    const prefix = task?.title ? `${task.title} · ` : '';
    return `${prefix}${formatState(payload.from)} → ${formatState(payload.to)}`;
  }
  if (event.type === 'personal-agent.task-linked') return task?.title ?? 'Saved to a personal agent';
  if (event.type === 'personal-agent.background-started') return task ? `Working in the background · ${task.title}` : 'A personal agent started authorized background work';
  if (event.type === 'personal-agent.background-stopped' && typeof payload.state === 'string') {
    return task ? `Background attempt ${formatState(payload.state)} · ${task.title}` : `A personal agent background attempt ${formatState(payload.state)}`;
  }
  if (event.type === 'personal-agent.background-authorized') return task ? `Allowed background work · ${task.title}` : 'A task was allowed to run in the background';
  if (event.type === 'personal-agent.background-revoked') return task ? `Removed background permission · ${task.title}` : 'Background permission was removed from a task';
  if (event.type === 'personal-agent.schedule-created') {
    const dueAt = safeScheduleTime(payload.dueAt, payload.timeZone);
    return dueAt ? `${scheduleCadence(payload)} task planned for ${dueAt}` : `${scheduleCadence(payload)} task was scheduled`;
  }
  if (event.type === 'personal-agent.schedule-disabled') return 'The scheduled task was removed from future runs';
  if (event.type === 'personal-agent.schedule-skipped') {
    if (payload.reason === 'daylight-saving-gap') return 'This recurring occurrence was skipped because the local time did not exist when clocks moved forward';
    if (payload.reason === 'misfire') return 'An overdue scheduled occurrence was skipped while ECHA was offline';
    return 'The scheduled task was skipped because ECHA was offline';
  }
  if (event.type === 'personal-agent.schedule-promoted') return task ? `Scheduled task added to your queue · ${task.title}` : 'Scheduled task added to your queue';
  if (event.type === 'personal-agent.schedule-advanced') {
    const nextDueAt = safeScheduleTime(payload.nextLocalDateTime ?? payload.nextDueAt, payload.timeZone);
    const index = typeof payload.occurrenceIndex === 'number' && Number.isSafeInteger(payload.occurrenceIndex) && payload.occurrenceIndex >= 0
      ? payload.occurrenceIndex : null;
    return nextDueAt ? `Next occurrence planned for ${nextDueAt}${index === null ? '' : ` · ${index} previous occurrences recorded`}`
      : 'The next recurring occurrence was planned';
  }
  if (event.type === 'personal-agent.schedule-occurrences-coalesced') {
    const count = typeof payload.count === 'number' && Number.isSafeInteger(payload.count) && payload.count > 0 ? payload.count : null;
    const through = typeof payload.throughLocalDateTime === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(payload.throughLocalDateTime)
      ? payload.throughLocalDateTime : null;
    return count === null ? 'Missed recurring dates were coalesced'
      : `ECHA coalesced ${count} overdue ${count === 1 ? 'occurrence' : 'occurrences'}${through ? ` through ${through}` : ''}`;
  }
  if (event.type === 'personal-agent.schedule-ended') return 'This recurring schedule reached the supported calendar limit; existing tasks remain in history';
  if (event.type === 'personal-agent.trigger-created') return 'Watching this project for the selected task event';
  if (event.type === 'personal-agent.trigger-fired') return task ? `Created a follow-up task · ${task.title}` : 'A project event created a personal-agent follow-up task';
  if (event.type === 'personal-agent.trigger-notification') return task ? `Follow-up task created · ${task.title}` : 'A personal-agent follow-up task was created';
  if (event.type === 'personal-agent.trigger-revoked') return 'Stopped future follow-up tasks for this trigger';
  if (event.type === 'conversation.task-linked') return task?.title ?? 'Linked to this conversation';
  if (event.type === 'tool.outbox-enqueued') return 'A side-effect intent was saved before dispatch';
  if (event.type === 'tool.outbox-dispatching') {
    const attempts = typeof payload.deliveryAttempts === 'number' && Number.isSafeInteger(payload.deliveryAttempts) && payload.deliveryAttempts > 0
      ? payload.deliveryAttempts : null;
    return attempts === null ? 'A side effect is being dispatched' : `Dispatch attempt ${attempts} started`;
  }
  if (event.type === 'tool.finished' && payload.state === 'succeeded') return 'The task action completed successfully';
  if (event.type === 'tool.finished' && payload.state === 'failed') return 'The task action failed';
  if (event.type === 'tool.uncertain') return 'A side effect may have happened; review it before retrying';
  if (event.type === 'agent.assignment-created') {
    const specialist = typeof payload.specialist === 'string' && /^[a-z-]{1,32}$/.test(payload.specialist)
      ? payload.specialist.replaceAll('-', ' ') : 'specialist';
    return task ? `Assigned ${specialist} agent · ${task.title}` : `Assigned a ${specialist} specialist`;
  }
  if (event.type === 'agent.supervisor-child-started') return task ? `Specialist started · ${task.title}` : 'A specialist began working';
  if (event.type === 'agent.supervisor-child-finished' && typeof payload.taskState === 'string') {
    return task ? `Specialist task ${formatState(payload.taskState)} · ${task.title}` : `Specialist task ${formatState(payload.taskState)}`;
  }
  if (event.type === 'agent.supervisor-child-blocked') return task ? `Specialist task needs attention · ${task.title}` : 'A specialist task needs attention';
  if (event.type === 'agent.supervisor-run-queued') return 'A bounded specialist run entered the queue';
  if (event.type === 'agent.supervisor-run-started') return 'A bounded specialist run started';
  if (event.type === 'agent.supervisor-run-needs-review') return 'Specialist results are waiting for review';
  if (event.type === 'agent.supervisor-run-completed') return 'The specialist run finished; review its reports before relying on their claims';
  if (event.type === 'agent.supervisor-run-cancelled') return 'The specialist run was cancelled';
  if (event.type === 'agent.supervisor-run-deadline-exceeded') return 'The specialist run reached its time limit and needs review';
  if (event.type === 'agent.supervisor-run-recovered') return 'The specialist run was recovered after a restart';
  if (event.type.startsWith('agent.supervisor-parent-recovery-')) return 'A reviewed recovery handoff changed state';
  if (event.type.startsWith('agent.supervisor-synthesis-')) return 'A specialist synthesis draft changed state';
  if (task) return task.title;
  if (event.type === 'task.created') return 'Added to the task queue';
  if (event.type === 'task.plan-step-started') return 'A task step started';
  if (event.type === 'task.plan-step-finished' && typeof payload.state === 'string') return `A task step ${formatState(payload.state)}`;
  return null;
}

export function activityEventLabel(type: string, eventPayload?: unknown): string {
  if (type === 'workspace.cleanup-uncertain') return 'Container cleanup uncertain';
  if (type === 'terminal.completed' && eventPayload && typeof eventPayload === 'object' && !Array.isArray(eventPayload)) {
    const payload = eventPayload as Record<string, unknown>;
    if (payload.terminationUncertain === true || payload.outcome === 'uncertain') return 'Terminal termination uncertain';
    if (payload.outcome === 'failed') return 'Terminal task failed';
    if (payload.outcome === 'cancelled') return 'Terminal task cancelled';
    if (payload.outcome === 'timed-out') return 'Terminal task timed out';
    if (payload.outcome === 'output-capped') return 'Terminal output capped';
  }
  if (type === 'browser.form-submitted' && eventPayload && typeof eventPayload === 'object' && !Array.isArray(eventPayload)) {
    const outcome = (eventPayload as Record<string, unknown>).outcome;
    if (outcome === 'uncertain') return 'Local form outcome uncertain';
    if (outcome === 'failed') return 'Local form submission stopped';
    if (outcome === 'cancelled') return 'Local form submission cancelled';
    if (outcome === 'succeeded') return 'Local form submitted';
  }
  if (type === 'browser.link-navigated' && eventPayload && typeof eventPayload === 'object' && !Array.isArray(eventPayload)) {
    const outcome = (eventPayload as Record<string, unknown>).outcome;
    if (outcome === 'uncertain') return 'Local link outcome uncertain';
    if (outcome === 'failed') return 'Local link navigation stopped';
    if (outcome === 'cancelled') return 'Local link navigation cancelled';
    if (outcome === 'succeeded') return 'Local link opened';
  }
  if (type === 'browser.file-uploaded' && eventPayload && typeof eventPayload === 'object' && !Array.isArray(eventPayload)) {
    const outcome = (eventPayload as Record<string, unknown>).outcome;
    if (outcome === 'uncertain') return 'Local file upload outcome uncertain';
    if (outcome === 'failed') return 'Local file upload stopped';
    if (outcome === 'cancelled') return 'Local file upload cancelled';
    if (outcome === 'succeeded') return 'Local file uploaded';
  }
  if (type === 'browser.file-download-approved') return 'Local file download approved';
  if (type === 'browser.file-downloaded' && eventPayload && typeof eventPayload === 'object' && !Array.isArray(eventPayload)) {
    const outcome = (eventPayload as Record<string, unknown>).outcome;
    if (outcome === 'uncertain') return 'Local file download outcome uncertain';
    if (outcome === 'failed') return 'Local file download stopped';
    if (outcome === 'cancelled') return 'Local file download cancelled';
    if (outcome === 'succeeded') return 'Local file ready to save';
  }
  const labels: Record<string, string> = {
    'remote.queued': 'Remote job queued', 'remote.leased': 'Remote job started', 'remote.completed': 'Remote job completed',
    'remote.review': 'Remote job needs review', 'remote.cancelled': 'Remote job cancelled', 'remote.worker-revoked': 'Remote worker revoked',
    'artifact.created': 'Artifact saved', 'artifact.updated': 'Artifact revised', 'artifact.deleted': 'Artifact removed',
    'image-asset.created': 'Project image saved', 'image-asset.deleted': 'Project image removed',
    'terminal.completed': 'Terminal task finished', 'terminal.session-started': 'Terminal session started',
    'terminal.session-stopped': 'Terminal session stopped', 'mcp.tool-call': 'Connected tool used', 'mcp.progress': 'Connected tool progress',
    'plugin.tool-call': 'Plugin tool used', 'computer.uia-action': 'Desktop action recorded', 'patch.applied': 'Approved change applied',
    'patch.rejected': 'Change proposal rejected',
    'browser.access-enabled': 'Local browser access approved', 'browser.page-opened': 'Local page opened', 'browser.page-read': 'Local page inspected', 'browser.accessibility-read': 'Local page accessibility inspected',
    'browser.child-frames-listed': 'Same-origin frames inspected', 'browser.child-frame-read': 'Same-origin frame read',
    'browser.open-shadow-observation': 'Open shadow element inspected', 'browser.open-shadow-read': 'Open shadow element rechecked',
    'browser.javascript-dialog': 'Browser dialog blocked', 'browser.session-lost': 'Local browser session ended',
    'browser.screenshot-consent': 'Local screenshot analysis approved', 'browser.screenshot-captured': 'Local page screenshot captured', 'browser.screenshot-analysis': 'Local screenshot analysis finished',
    'browser.form-approved': 'Local form submission approved', 'browser.form-submitted': 'Local form submitted',
    'browser.link-approved': 'Local link destination approved', 'browser.link-navigated': 'Local link navigation finished',
    'browser.file-upload-approved': 'Local file upload approved', 'browser.file-uploaded': 'Local file upload finished',
    'browser.file-download-approved': 'Local file download approved', 'browser.file-downloaded': 'Local file download finished',
    'task.created': 'Task created', 'task.queued': 'Task added to the queue', 'task.started': 'Task started',
    'task.execution-bound': 'Execution environment authorized', 'task.follow-up-created': 'Follow-up task created',
    'task.transitioned': 'Task updated', 'task.completed': 'Task completed', 'task.failed': 'Task stopped with an error',
    'task.cancelled': 'Task cancelled', 'task.blocked': 'Task needs attention', 'task.plan-step-started': 'Task step started',
    'task.question-created': 'ECHA needs your input', 'task.question-answered': 'Answer saved', 'task.question-dismissed': 'Question dismissed',
    'task.plan-step-finished': 'Task step finished', 'task.human-reviewed': 'Personal-agent report reviewed',
    'approval.requested': 'Approval requested', 'approval.denied': 'Approval declined',
    'approval.granted': 'Approval granted', 'approval.revoked': 'Approval revoked',
    'patch.approved': 'Change approved', 'patch.reconciled': 'Change outcome checked',
    'knowledge.synced': 'Project knowledge synchronized', 'knowledge.cleared': 'Project knowledge cleared',
    'knowledge.refresh-enabled': 'Background knowledge scan enabled', 'knowledge.refresh-disabled': 'Background knowledge scan disabled',
    'knowledge.refresh-root-revoked': 'Background knowledge access revoked', 'knowledge.refresh-retrying': 'Background knowledge scan delayed',
    'knowledge.refresh-recovered': 'Background knowledge scan recovered', 'knowledge.refresh-ready': 'Background knowledge scan ready',
    'memory.corrected': 'Memory corrected', 'memory.superseded': 'Memory replaced', 'memory.expired': 'Memory expired',
    'memory.settings-changed': 'Memory settings updated', 'memory.capture-queued': 'Memory capture queued',
    'memory.capture-processing': 'Memory capture started', 'memory.capture-finished': 'Memory capture finished',
    'memory.capture-failed': 'Memory capture failed',
    'plugin.installed': 'Plugin installed', 'plugin.updated': 'Plugin updated', 'plugin.configured': 'Plugin settings updated',
    'plugin.uninstalled': 'Plugin removed', 'plugin.permissions-review-required': 'Plugin permissions need review',
    'conversation.created': 'Conversation created', 'conversation.renamed': 'Conversation renamed',
    'conversation.archived': 'Conversation archived', 'conversation.restored': 'Conversation restored',
    'conversation.deleted': 'Conversation moved to trash', 'conversation.undeleted': 'Conversation restored from trash',
    'conversation.purged': 'Conversation permanently removed', 'conversation.mode-changed': 'Conversation mode changed',
    'conversation.message-edited': 'Message edited',
    'message.created': 'Message added', 'project.instructions-updated': 'Project instructions updated',
    'project.privacy-updated': 'Project privacy updated', 'workspace.verification-evidence': 'Workspace verification recorded',
    'workspace.review-acknowledged': 'Workspace review acknowledged', 'task.workspace-verification-attested': 'Workspace verification attested',
    'patch.proposed': 'A change is ready to review', 'tool.started': 'A tool started', 'tool.completed': 'A tool finished',
    'tool.claimed': 'A task action started', 'tool.finished': 'A task action finished',
    'tool.outbox-enqueued': 'Side effect queued', 'tool.outbox-dispatching': 'Side effect dispatch started',
    'tool.uncertain': 'Side effect needs review',
    'personal-agent.task-linked': 'Personal-agent task saved', 'personal-agent.background-started': 'Personal agent started working',
    'personal-agent.background-stopped': 'Personal-agent run finished', 'personal-agent.background-authorized': 'Background work allowed',
    'personal-agent.background-revoked': 'Background permission removed', 'personal-agent.schedule-created': 'Task scheduled',
    'personal-agent.schedule-disabled': 'Schedule disabled', 'personal-agent.schedule-promoted': 'Scheduled task is ready',
    'personal-agent.schedule-skipped': 'Scheduled task skipped', 'conversation.task-linked': 'Task linked to conversation',
    'personal-agent.schedule-advanced': 'Recurring schedule advanced',
    'personal-agent.schedule-occurrences-coalesced': 'Missed occurrences summarized',
    'personal-agent.schedule-ended': 'Recurring schedule ended',
    'personal-agent.trigger-created': 'Project event watch added', 'personal-agent.trigger-fired': 'Follow-up task created',
    'personal-agent.trigger-notification': 'Personal-agent update', 'personal-agent.trigger-revoked': 'Project event watch stopped',
    'agent.assignment-created': 'Specialist assigned', 'agent.supervisor-child-started': 'Specialist started work',
    'agent.supervisor-child-finished': 'Specialist finished a task', 'agent.supervisor-child-blocked': 'Specialist needs attention',
    'agent.supervisor-run-queued': 'Specialist run queued', 'agent.supervisor-run-started': 'Specialist run started',
    'agent.supervisor-run-needs-review': 'Specialist run needs review', 'agent.supervisor-run-completed': 'Specialist run finished',
    'agent.supervisor-run-cancelled': 'Specialist run cancelled', 'agent.supervisor-run-recovered': 'Specialist run recovered',
    'agent.supervisor-run-deadline-exceeded': 'Specialist run needs review',
    'memory.created': 'Memory saved', 'memory.deleted': 'Memory removed', 'project.created': 'Project created'
  };
  return labels[type] ?? 'ECHA update';
}

function formatState(value: string): string {
  const labels: Record<string, string> = {
    queued: 'queued', paused: 'paused', running: 'running', waiting: 'waiting', verifying: 'awaiting review',
    completed: 'completed', failed: 'failed', blocked: 'blocked', cancelled: 'cancelled', recovering: 'recovering'
  };
  return labels[value] ?? 'updated';
}
