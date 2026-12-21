import assert from 'node:assert/strict';
import test from 'node:test';
import { activityEventArtifactId, activityEventDescription, activityEventLabel, activityEventTaskId } from '../src/ui/activity-events.js';
import type { ActivityEvent, ActivityTask } from '../src/ui/activity-center.js';

const task: ActivityTask = {
  id: 'task-1', title: 'Research the project architecture', state: 'running', updatedAt: '2026-12-11T00:00:00.000Z'
};

function event(type: string, payload: unknown): ActivityEvent {
  return { id: 'event-1', sequence: 3, type, createdAt: '2026-12-11T00:00:00.000Z', payload };
}

test('project image activity reports lifecycle without exposing image titles or contents', () => {
  for (const [type, label, description] of [
    ['image-asset.created', 'Project image saved', 'Saved an image to the project library'],
    ['image-asset.deleted', 'Project image removed', 'Removed an image from the project library']
  ] as const) {
    const item = event(type, { id: 'image', title: 'Private title', pixels: 'Private image' });
    assert.equal(activityEventLabel(type, item.payload), label);
    assert.equal(activityEventDescription(item, []), description);
    assert.equal(activityEventArtifactId(item), null);
  }
});

test('knowledge refresh activity explains state changes without displaying paths or errors', () => {
  const cases = [
    ['enabled', 'Background knowledge scan enabled', /approved/u],
    ['disabled', 'Background knowledge scan disabled', /turned off/u],
    ['root-revoked', 'Background knowledge access revoked', /Review the folder/u],
    ['retrying', 'Background knowledge scan delayed', /retry/u],
    ['recovered', 'Background knowledge scan recovered', /successfully/u],
    ['ready', 'Background knowledge scan ready', /first local knowledge scan completed/u]
  ] as const;
  for (const [state, label, description] of cases) {
    const item = event(`knowledge.refresh-${state}`, { path: 'PRIVATE_PATH', error: 'PRIVATE_ERROR' });
    assert.equal(activityEventLabel(item.type), label);
    const text = activityEventDescription(item, [task]);
    assert.match(text ?? '', description); assert.doesNotMatch(text ?? '', /PRIVATE/u);
  }
});

test('artifact links only accept IDs from live artifact event contracts', () => {
  const id = '12345678-1234-1234-1234-123456789abc';
  for (const type of ['artifact.created', 'artifact.updated']) assert.equal(activityEventArtifactId(event(type, { id })), id);
  for (const type of ['artifact.deleted', 'task.created', 'artifact.unknown']) assert.equal(activityEventArtifactId(event(type, { id })), null);
  for (const value of [null, '', '../private', id + '\n', { id }]) assert.equal(activityEventArtifactId(event('artifact.created', { id: value })), null);
});

test('connected tool progress displays bounded numbers and never displays server text', () => {
  const progress = event('mcp.progress', { taskId: 'task-1', progress: 2, total: 4, message: 'private text' });
  assert.equal(activityEventTaskId(progress), 'task-1');
  assert.equal(activityEventDescription(progress, [task]), 'Connected tool progress 2 of 4');
  assert.equal(activityEventDescription(event('mcp.progress', { progress: 2, total: 1 }), [task]), 'Connected tool progress 2');
  assert.equal(activityEventDescription(event('mcp.progress', { progress: 'private text' }), [task]), null);
});

test('execution timeline describes only recognized local execution policies', () => {
  const payload = { taskId: 'task-1', location: 'local', engine: 'native', privacy: 'local-only', path: 'private' };
  assert.equal(activityEventTaskId(event('task.execution-bound', payload)), 'task-1');
  assert.equal(activityEventLabel('task.execution-bound'), 'Execution environment authorized');
  assert.equal(activityEventDescription(event('task.execution-bound', payload), [task]), 'Local workspace · ECHA worker · Local-only');
  assert.equal(activityEventDescription(event('task.execution-bound', { ...payload, location: 'remote' }), [task]), null);
  assert.equal(activityEventDescription(event('task.execution-bound', { ...payload, engine: 'unknown' }), [task]), null);
});

test('activity task links read only identifiers from known task event contracts', () => {
  assert.equal(activityEventTaskId(event('task.transitioned', { id: 'task-1', from: 'queued', to: 'running' })), 'task-1');
  assert.equal(activityEventTaskId(event('personal-agent.task-linked', { agentId: 'agent-1', taskId: 'task-1' })), 'task-1');
  assert.equal(activityEventTaskId(event('personal-agent.background-started', { taskId: 'task-1' })), 'task-1');
  assert.equal(activityEventTaskId(event('personal-agent.schedule-promoted', { taskId: 'task-1' })), 'task-1');
  assert.equal(activityEventTaskId(event('personal-agent.trigger-fired', { taskId: 'task-1', sourceTaskId: 'source-1' })), 'task-1');
  assert.equal(activityEventTaskId(event('personal-agent.trigger-notification', { taskId: 'task-1' })), 'task-1');
  assert.equal(activityEventTaskId(event('browser.page-read', { taskId: 'task-1', outcome: 'succeeded' })), 'task-1');
  assert.equal(activityEventTaskId(event('browser.accessibility-read', { taskId: 'task-1', outcome: 'succeeded' })), 'task-1');
  assert.equal(activityEventTaskId(event('browser.open-shadow-observation', { taskId: 'task-1', outcome: 'succeeded' })), 'task-1');
  assert.equal(activityEventTaskId(event('browser.open-shadow-read', { taskId: 'task-1', outcome: 'succeeded' })), 'task-1');
  assert.equal(activityEventTaskId(event('browser.javascript-dialog', { taskId: 'task-1', outcome: 'succeeded', dialogType: 'confirm' })), 'task-1');
  assert.equal(activityEventTaskId(event('browser.session-lost', { taskId: 'task-1', outcome: 'failed' })), 'task-1');
  assert.equal(activityEventTaskId(event('browser.form-approved', { taskId: 'task-1', outcome: 'granted' })), 'task-1');
  assert.equal(activityEventTaskId(event('browser.form-submitted', { taskId: 'task-1', outcome: 'succeeded' })), 'task-1');
  assert.equal(activityEventTaskId(event('browser.link-approved', { taskId: 'task-1', outcome: 'granted' })), 'task-1');
  assert.equal(activityEventTaskId(event('browser.link-navigated', { taskId: 'task-1', outcome: 'uncertain' })), 'task-1');
  assert.equal(activityEventTaskId(event('agent.assignment-created', { childTaskId: 'task-1', parentTaskId: 'parent-1' })), 'task-1');
  assert.equal(activityEventTaskId(event('agent.supervisor-child-started', { childTaskId: 'task-1' })), 'task-1');
  assert.equal(activityEventTaskId(event('agent.supervisor-run-queued', { parentTaskId: 'parent-1' })), 'parent-1');
  assert.equal(activityEventTaskId(event('plugin.enabled', { taskId: 'task-1' })), null);
  assert.equal(activityEventTaskId(event('task.created', { id: 'bad\nidentifier' })), null);
});

test('activity descriptions show task context and allow-listed state transitions', () => {
  assert.equal(activityEventDescription(event('browser.access-enabled', { taskId: 'task-1', url: 'private' }), [task]),
    'The user approved one local page in an isolated browser');
  assert.equal(activityEventDescription(event('browser.page-opened', { taskId: 'task-1', outcome: 'succeeded', url: 'private' }), [task]),
    'The approved local page opened');
  assert.equal(activityEventDescription(event('browser.page-read', { taskId: 'task-1', outcome: 'failed', pageText: 'private' }), [task]),
    'Could not read the approved local page');
  assert.equal(activityEventLabel('browser.open-shadow-observation', { taskId: 'task-1', outcome: 'succeeded', text: 'private' }),
    'Open shadow element inspected');
  assert.equal(activityEventDescription(event('browser.open-shadow-read', { taskId: 'task-1', outcome: 'failed', text: 'private' }), [task]),
    'Open shadow observation rechecked but needs a fresh observation');
  assert.equal(activityEventLabel('browser.javascript-dialog', { taskId: 'task-1', outcome: 'succeeded', dialogType: 'confirm' }),
    'Browser dialog blocked');
  assert.equal(activityEventLabel('browser.session-lost', { taskId: 'task-1', outcome: 'failed', message: 'PRIVATE_CRASH_DETAIL' }),
    'Local browser session ended');
  assert.equal(activityEventDescription(event('browser.session-lost', { taskId: 'task-1', outcome: 'failed', message: 'PRIVATE_CRASH_DETAIL' }), [task]),
    'The isolated local browser became unavailable. ECHA interrupted this task; review any in-flight action before retrying.');
  assert.equal(activityEventDescription(event('browser.javascript-dialog', { taskId: 'task-1', outcome: 'succeeded', dialogType: 'confirm', message: 'PRIVATE_DIALOG_TEXT' }), [task]),
    'A page opened a confirmation dialog. ECHA dismissed it and stopped the browser task.');
  assert.equal(activityEventDescription(event('browser.javascript-dialog', { taskId: 'task-1', outcome: 'failed', dialogType: 'prompt', prompt: 'PRIVATE_PROMPT' }), [task]),
    'A page opened a prompt dialog. ECHA stopped the browser task because it could not safely dismiss the dialog.');
  assert.equal(activityEventDescription(event('browser.javascript-dialog', { taskId: 'task-1', outcome: 'succeeded', dialogType: 'unknown' }), [task]),
    'A page opened an unrecognized dialog. ECHA dismissed it and stopped the browser task.');
  assert.equal(activityEventDescription(event('browser.form-approved', { taskId: 'task-1', outcome: 'granted', value: 'private' }), [task]),
    'The user approved one exact local form submission');
  assert.equal(activityEventDescription(event('browser.form-submitted', { taskId: 'task-1', outcome: 'succeeded', value: 'private' }), [task]),
    'Submitted the approved local form');
  assert.equal(activityEventDescription(event('browser.form-submitted', { taskId: 'task-1', outcome: 'uncertain', value: 'private' }), [task]),
    'The approved form may have been submitted; check its result before retrying');
  assert.equal(activityEventDescription(event('browser.link-approved', { taskId: 'task-1', destinationUrl: 'private' }), [task]),
    'The user approved one exact same-origin link destination');
  assert.equal(activityEventDescription(event('browser.link-navigated', { taskId: 'task-1', outcome: 'uncertain', destinationUrl: 'private' }), [task]),
    'The reviewed link may have opened; inspect the current page before trying again');
  assert.equal(activityEventDescription(event('task.transitioned', { id: 'task-1', from: 'queued', to: 'verifying' }), [task]),
    'Research the project architecture · queued → awaiting review');
  assert.equal(activityEventDescription(event('task.transitioned', { id: 'task-1', from: 'queued', to: 'paused' }), [task]),
    'Research the project architecture · queued → paused');
  assert.equal(activityEventDescription(event('task.transitioned', { id: 'task-1', from: 'paused', to: 'queued' }), [task]),
    'Research the project architecture · paused → queued');
  assert.equal(activityEventDescription(event('personal-agent.task-linked', { taskId: 'task-1' }), [task]), 'Research the project architecture');
  assert.equal(activityEventDescription(event('personal-agent.background-started', { taskId: 'task-1' }), [task]),
    'Working in the background · Research the project architecture');
  assert.equal(activityEventDescription(event('personal-agent.background-stopped', { taskId: 'task-1', state: 'verifying' }), [task]),
    'Background attempt awaiting review · Research the project architecture');
  assert.equal(activityEventDescription(event('personal-agent.background-revoked', { taskId: 'task-1' }), [task]),
    'Removed background permission · Research the project architecture');
  assert.equal(activityEventDescription(event('task.created', { id: 'task-2' }), []), 'Added to the task queue');
  assert.match(activityEventDescription(event('personal-agent.schedule-created', { dueAt: '2026-12-12T12:00:00.000Z', objective: 'private content' }), []) ?? '', /^One-time task planned for /);
  assert.equal(activityEventDescription(event('personal-agent.schedule-disabled', { scheduleId: 'schedule-1' }), []), 'The scheduled task was removed from future runs');
  assert.equal(activityEventDescription(event('personal-agent.schedule-skipped', { objective: 'private content' }), []), 'The scheduled task was skipped because ECHA was offline');
  assert.equal(activityEventDescription(event('personal-agent.schedule-promoted', { taskId: 'task-1' }), [task]), 'Scheduled task added to your queue · Research the project architecture');
  assert.equal(activityEventDescription(event('personal-agent.trigger-fired', { taskId: 'task-1', objective: 'private source text' }), [task]),
    'Created a follow-up task · Research the project architecture');
  assert.equal(activityEventDescription(event('personal-agent.trigger-notification', { taskId: 'task-1', sourceTaskId: 'source-1' }), [task]),
    'Follow-up task created · Research the project architecture');
  assert.equal(activityEventDescription(event('personal-agent.trigger-created', { objective: 'do private work' }), []),
    'Watching this project for the selected task event');
  assert.equal(activityEventDescription(event('tool.outbox-enqueued', { taskId: 'task-1', toolId: 'workspace.write', input: 'private' }), []),
    'A side-effect intent was saved before dispatch');
  assert.equal(activityEventDescription(event('tool.outbox-dispatching', { taskId: 'task-1', deliveryAttempts: 2 }), []),
    'Dispatch attempt 2 started');
  assert.equal(activityEventDescription(event('tool.finished', { taskId: 'task-1', state: 'succeeded' }), []),
    'The task action completed successfully');
  assert.equal(activityEventDescription(event('tool.finished', { taskId: 'task-1', state: 'failed' }), []),
    'The task action failed');
  assert.equal(activityEventTaskId(event('tool.outbox-dispatching', { taskId: 'task-1', input: 'private' })), 'task-1');
  assert.equal(activityEventDescription(event('tool.uncertain', { taskId: 'task-1', arbitrary: 'private' }), []),
    'A side effect may have happened; review it before retrying');
  assert.equal(activityEventDescription(event('agent.assignment-created', {
    childTaskId: 'task-1', specialist: 'research', objective: 'private payload text'
  }), [task]), 'Assigned research agent · Research the project architecture');
  assert.equal(activityEventDescription(event('agent.supervisor-child-finished', {
    childTaskId: 'task-1', taskState: 'verifying', evidence: 'private evidence text'
  }), [task]), 'Specialist task awaiting review · Research the project architecture');
  assert.equal(activityEventDescription(event('agent.supervisor-child-blocked', {
    childTaskId: 'task-1', reason: 'private reason'
  }), [task]), 'Specialist task needs attention · Research the project architecture');
});

test('activity schedule events explain recurrence, chosen timezone, recovery, and calendar skips', () => {
  const created = activityEventDescription(event('personal-agent.schedule-created', {
    recurring: true, recurrence: { frequency: 'weekly', weekdays: [3] }, localDateTime: '2026-12-16T13:06',
    timeZone: 'Asia/Kolkata', dueAt: '2026-12-16T07:36:00.000Z'
  }), []);
  assert.match(created ?? '', /^Recurring weekly task planned for /);
  assert.match(created ?? '', /Asia\/Kolkata/);
  assert.equal(activityEventDescription(event('personal-agent.schedule-skipped', { reason: 'daylight-saving-gap' }), []),
    'This recurring occurrence was skipped because the local time did not exist when clocks moved forward');
  assert.equal(activityEventDescription(event('personal-agent.schedule-skipped', { reason: 'misfire' }), []),
    'An overdue scheduled occurrence was skipped while ECHA was offline');
  const advanced = activityEventDescription(event('personal-agent.schedule-advanced', {
    nextLocalDateTime: '2026-12-23T13:06', timeZone: 'Asia/Kolkata', occurrenceIndex: 4
  }), []);
  assert.match(advanced ?? '', /^Next occurrence planned for .+ \(Asia\/Kolkata\) · 4 previous occurrences recorded$/);
  assert.equal(activityEventDescription(event('personal-agent.schedule-occurrences-coalesced', {
    count: 3, throughLocalDateTime: '2026-12-23T13:06'
  }), []), 'ECHA coalesced 3 overdue occurrences through 2026-12-23T13:06');
  assert.match(activityEventDescription(event('personal-agent.schedule-ended', {}), []) ?? '', /existing tasks remain in history/);
});

test('activity labels use concise product language instead of exposing event type names', () => {
  assert.equal(activityEventTaskId(event('task.question-created', { taskId: 'task-1', questionId: 'question-1' })), 'task-1');
  assert.equal(activityEventLabel('task.question-created'), 'ECHA needs your input');
  assert.equal(activityEventLabel('task.question-answered'), 'Answer saved');
  assert.equal(activityEventLabel('task.question-dismissed'), 'Question dismissed');
  assert.equal(activityEventDescription(event('task.question-created', {
    taskId: 'task-1', questionId: 'question-1', question: 'private question text'
  }), [task]), 'ECHA paused this task and is waiting for your answer');
  assert.equal(activityEventDescription(event('task.question-answered', {
    taskId: 'task-1', questionId: 'question-1', answer: 'private answer text'
  }), [task]), 'Your answer was saved for this task');
  assert.equal(activityEventDescription(event('task.question-dismissed', {
    taskId: 'task-1', questionId: 'question-1', question: 'private question text'
  }), [task]), 'The clarification question was dismissed and the task remains stopped');
  assert.equal(activityEventLabel('browser.access-enabled'), 'Local browser access approved');
  assert.equal(activityEventLabel('browser.page-opened'), 'Local page opened');
  assert.equal(activityEventLabel('browser.page-read'), 'Local page inspected');
  assert.equal(activityEventLabel('browser.accessibility-read'), 'Local page accessibility inspected');
  assert.equal(activityEventDescription(event('browser.accessibility-read', { taskId: 'task-1', outcome: 'succeeded' }), [task]),
    'Read an accessibility summary from the approved local page');
  assert.equal(activityEventLabel('browser.form-submitted', { outcome: 'succeeded' }), 'Local form submitted');
  assert.equal(activityEventLabel('browser.form-submitted', { outcome: 'uncertain' }), 'Local form outcome uncertain');
  assert.equal(activityEventLabel('browser.form-submitted', { outcome: 'failed' }), 'Local form submission stopped');
  assert.equal(activityEventLabel('browser.form-submitted', { outcome: 'cancelled' }), 'Local form submission cancelled');
  assert.equal(activityEventLabel('browser.link-navigated', { outcome: 'succeeded' }), 'Local link opened');
  assert.equal(activityEventLabel('browser.link-navigated', { outcome: 'uncertain' }), 'Local link outcome uncertain');
  assert.equal(activityEventLabel('browser.file-download-approved'), 'Local file download approved');
  assert.equal(activityEventLabel('browser.file-downloaded', { outcome: 'succeeded' }), 'Local file ready to save');
  assert.equal(activityEventLabel('browser.file-downloaded', { outcome: 'uncertain' }), 'Local file download outcome uncertain');
  assert.equal(activityEventLabel('artifact.created'), 'Artifact saved');
  assert.equal(activityEventLabel('artifact.updated'), 'Artifact revised');
  assert.equal(activityEventLabel('artifact.deleted'), 'Artifact removed');
  assert.equal(activityEventLabel('personal-agent.schedule-created'), 'Task scheduled');
  assert.equal(activityEventLabel('personal-agent.schedule-advanced'), 'Recurring schedule advanced');
  assert.equal(activityEventLabel('tool.outbox-enqueued'), 'Side effect queued');
  assert.equal(activityEventLabel('tool.outbox-dispatching'), 'Side effect dispatch started');
  assert.equal(activityEventLabel('tool.uncertain'), 'Side effect needs review');
  assert.equal(activityEventLabel('personal-agent.background-started'), 'Personal agent started working');
  assert.equal(activityEventLabel('personal-agent.trigger-fired'), 'Follow-up task created');
  assert.equal(activityEventLabel('agent.supervisor-child-started'), 'Specialist started work');
  assert.equal(activityEventLabel('agent.supervisor-run-needs-review'), 'Specialist run needs review');
  assert.equal(activityEventLabel('unknown.event'), 'ECHA update');
});

test('activity descriptions do not expose arbitrary event payload text', () => {
  assert.equal(activityEventDescription(event('artifact.created', { name: 'private.md', content: 'private answer text' }), []),
    'Saved an ECHA answer as a project artifact');
  assert.equal(activityEventDescription(event('artifact.updated', { name: 'private.md', content: 'private answer text' }), []),
    'Saved a new artifact revision');
  assert.equal(activityEventDescription(event('artifact.deleted', { name: 'private.md' }), []), 'Removed a saved project artifact');
  assert.equal(activityEventDescription(event('unknown.event', { message: 'private user text', authorization: 'secret' }), []), null);
  assert.equal(activityEventDescription(event('browser.file-downloaded', {
    taskId: 'task-1', outcome: 'succeeded', fileName: 'PRIVATE_NAME.pdf', bytes: 'PRIVATE_BYTES'
  }), [task]), 'Prepared the reviewed local file for the user');
  assert.equal(activityEventDescription(event('task.transitioned', { id: 'task-2', from: 'secret', to: 'secret' }), []),
    'updated → updated');
});

test('activity labels and details summarize real terminal, connected-tool, desktop, patch, and report-review events safely', () => {
  const containerName = 'echa-test-12345678-1234-1234-1234-123456789abc';
  assert.equal(activityEventLabel('workspace.cleanup-uncertain'), 'Container cleanup uncertain');
  assert.equal(activityEventDescription(event('workspace.cleanup-uncertain', { containerName }), []),
    `Container cleanup could not be confirmed. Inspect ${containerName} before running tests again.`);
  assert.equal(activityEventDescription(event('workspace.cleanup-uncertain', { containerName: 'PRIVATE' }), []),
    'Container cleanup could not be confirmed. Inspect ECHA test containers before running tests again.');
  assert.equal(activityEventLabel('terminal.completed'), 'Terminal task finished');
  assert.equal(activityEventLabel('terminal.completed', { terminationUncertain: true, exitCode: 0 }), 'Terminal termination uncertain');
  assert.equal(activityEventDescription(event('terminal.completed', {
    exitCode: 0, terminationUncertain: true, outcome: 'succeeded', stdout: 'PRIVATE_OUTPUT'
  }), []), 'Terminal termination could not be confirmed. Check for remaining processes before retrying');
  assert.equal(activityEventDescription(event('terminal.completed', {
    command: 'echo PRIVATE_COMMAND', exitCode: 0, durationMs: 50, timedOut: false, cancelled: false
  }), []), 'The terminal task finished successfully');
  assert.equal(activityEventDescription(event('terminal.completed', {
    command: 'PRIVATE_COMMAND', exitCode: 1, timedOut: false, cancelled: false
  }), []), 'The terminal task exited with code 1');
  assert.equal(activityEventDescription(event('mcp.tool-call', {
    name: 'calendar.list_events', outcome: 'succeeded', arguments: 'PRIVATE_ARGUMENTS'
  }), []), 'calendar.list_events · Connected tool completed');
  assert.equal(activityEventDescription(event('mcp.tool-call', {
    name: 'calendar.list_events\nPRIVATE', outcome: 'failed', arguments: 'PRIVATE_ARGUMENTS'
  }), []), 'Connected tool failed');
  assert.equal(activityEventDescription(event('plugin.tool-call', {
    pluginId: 'PRIVATE_PLUGIN', toolName: 'search_files', outcome: 'failed', input: 'PRIVATE_INPUT'
  }), []), 'search_files · Plugin tool failed');
  assert.equal(activityEventDescription(event('computer.uia-action', {
    action: 'invoke', outcome: 'outcome-unknown', windowTitle: 'PRIVATE_WINDOW'
  }), []), 'Activated a desktop control needs an outcome check');
  assert.equal(activityEventDescription(event('patch.applied', { path: 'src/private.ts', content: 'PRIVATE_CONTENT' }), []),
    'Applied a project change after approval');
  assert.equal(activityEventLabel('task.human-reviewed'), 'Personal-agent report reviewed');
  assert.equal(activityEventDescription(event('task.human-reviewed', {
    taskId: 'task-1', reviewMode: 'personal-agent-report', decision: 'accept', note: 'PRIVATE_REVIEW_NOTE'
  }), [task]), 'Approved a personal-agent report after review');
  assert.equal(activityEventTaskId(event('task.human-reviewed', { taskId: 'task-1' })), 'task-1');
});
