import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PersonalAgentSchedule } from '../src/api.js';
import { TasksWorkspace, type ScheduledAgentWork } from '../src/ui/tasks-workspace.js';

const noop = () => {};
const schedule: PersonalAgentSchedule = {
  id: 'schedule-1', projectId: 'project-1', agentId: 'agent-1', objective: 'Review the weekly release notes',
  localDateTime: '2026-12-15T09:00', timeZone: 'Asia/Calcutta', disambiguation: null,
  dueAt: '2026-12-15T03:30:00.000Z', misfirePolicy: 'skip', backgroundAllowed: false,
  state: 'scheduled', taskId: null, createdAt: '2026-12-12T00:00:00.000Z', updatedAt: '2026-12-12T00:00:00.000Z',
  promotedAt: null, recurrence: { frequency: 'weekly', weekdays: [2, 4] }, occurrenceIndex: 0, occurrenceCount: 0,
  lastTaskId: null, terminalReason: null
};
const scheduledWork: ScheduledAgentWork[] = [{ agentId: 'agent-1', agentName: 'Research partner', schedule }];

function renderTasks(overrides: Partial<Parameters<typeof TasksWorkspace>[0]> = {}) {
  return renderToStaticMarkup(createElement(TasksWorkspace, {
    tasks: [], isLoading: false, error: null, runningTask: false, disabled: false, hasProject: true,
    scheduledAgentWork: scheduledWork, scheduledAgentWorkLoading: false, scheduledAgentWorkError: null,
    onCreateTask: async () => true, onCancelTask: noop, onVerifyTask: async () => true,
    onManageSchedules: noop, onRetryScheduledAgentWork: noop,
    ...overrides
  }));
}

test('Tasks shows real scheduled personal-agent work with owner, due time, permission and management route', () => {
  const disabledSchedule = { ...schedule, id: 'schedule-disabled', objective: 'Disabled future work', state: 'disabled' as const };
  const html = renderTasks({ scheduledAgentWork: [
    ...scheduledWork,
    { agentId: 'agent-1', agentName: 'Research partner', schedule: disabledSchedule }
  ] });
  assert.match(html, /Scheduled work/);
  assert.match(html, /Review the weekly release notes/);
  assert.match(html, /Research partner/);
  assert.match(html, /Asia\/Calcutta/);
  assert.match(html, /Unattended background work is not allowed for this schedule/);
  assert.match(html, /aria-label="Manage schedules for Research partner"/);
  assert.match(html, /Manage personal agents/);
  assert.doesNotMatch(html, /Disabled future work/);
});

test('Tasks keeps available scheduled work visible when another agent schedule query fails', () => {
  const html = renderTasks({ scheduledAgentWorkError: 'One agent could not be reached.' });
  assert.match(html, /role="alert"/);
  assert.match(html, /One agent could not be reached/);
  assert.match(html, /Review the weekly release notes/);
});

test('Tasks identifies the missing project instead of presenting an empty schedule as a loaded result', () => {
  const html = renderTasks({ hasProject: false, scheduledAgentWork: [], scheduledAgentWorkLoading: false });
  assert.match(html, /Choose a project to view its scheduled work/);
  assert.doesNotMatch(html, /No upcoming scheduled work for this project/);
});
