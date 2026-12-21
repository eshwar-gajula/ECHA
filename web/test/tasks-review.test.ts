import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Task } from '../src/api.js';
import { TasksWorkspace } from '../src/ui/tasks-workspace.js';

const baseTask: Task = {
  id: 'review-task', projectId: 'project-one', objective: 'Review the local research report', state: 'verifying', revision: 3,
  evidence: 'The agent recorded a report for the user to review.', createdAt: '2026-12-13T08:00:00.000Z',
  updatedAt: '2026-12-13T08:05:00.000Z'
};

function renderTask(task: Task): string {
  return renderToStaticMarkup(createElement(TasksWorkspace, {
    tasks: [task], selectedTaskId: task.id, onSelectedTaskChange: () => {}, onCreateTask: async () => true,
    onCancelTask: () => {}, onVerifyTask: async () => true
  }));
}

test('personal-agent report review presents explicit approve and decline decisions', () => {
  const markup = renderTask({ ...baseTask, reviewMode: 'personal-agent-report' });
  assert.match(markup, /Review ECHA’s report/);
  assert.match(markup, /The agent’s result is a report, not proof/);
  assert.match(markup, /Approve report/);
  assert.match(markup, /Decline report/);
  assert.match(markup, /data-review-decision="accept"/);
  assert.match(markup, /data-review-decision="reject"/);
  assert.match(markup, /At least 20 characters/);
  assert.doesNotMatch(markup, />Submit verification</);
});

test('workspace and coordinated-agent tasks never expose the personal-report approval controls', () => {
  const workspaceMarkup = renderTask({ ...baseTask, reviewMode: 'workspace-evidence' });
  assert.match(workspaceMarkup, /Independent verification/);
  assert.match(workspaceMarkup, /re-reads the saved workspace files/i);
  assert.match(workspaceMarkup, />Submit verification</);
  assert.doesNotMatch(workspaceMarkup, /Approve report/);

  const specialistMarkup = renderTask({ ...baseTask, reviewMode: 'specialist-assignment' });
  assert.match(specialistMarkup, /coordinated agent run/);
  assert.doesNotMatch(specialistMarkup, /Approve report/);
  assert.doesNotMatch(specialistMarkup, />Submit verification</);
});
