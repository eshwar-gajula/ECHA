import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Task } from '../src/api';
import { TasksWorkspace } from '../src/ui/tasks-workspace';

const task: Task = {
  id: 'task-1', projectId: 'project-1', objective: 'Review the release checklist', state: 'queued', revision: 2,
  evidence: null, createdAt: '2026-12-13T00:00:00.000Z', updatedAt: '2026-12-13T00:00:00.000Z'
};

function renderTask(state: Task['state']) {
  return renderToStaticMarkup(createElement(TasksWorkspace, {
    tasks: [{ ...task, state }], selectedTaskId: task.id, runningTask: false, disabled: false, hasProject: true,
    onCreateTask: async () => true, onCancelTask: () => {}, onPauseTask: async () => true,
    onResumeTask: async () => true, onVerifyTask: async () => true, onRunNext: () => {}
  }));
}

function buttonOpeningTag(markup: string, label: string): string {
  const labelIndex = markup.indexOf(label);
  assert.notEqual(labelIndex, -1, `Expected button text: ${label}`);
  const start = markup.lastIndexOf('<button', labelIndex);
  const end = markup.indexOf('>', start);
  return markup.slice(start, end + 1);
}

test('queued tasks expose pause and running tasks retain cancellation without showing pause controls', () => {
  const queuedMarkup = renderTask('queued');
  assert.match(queuedMarkup, /aria-label="Pause task: Review the release checklist"/);
  assert.match(queuedMarkup, />Pause<\/button>/);
  assert.doesNotMatch(queuedMarkup, /aria-label="Resume task:/);
  const runButton = buttonOpeningTag(queuedMarkup, 'Run next task');
  assert.doesNotMatch(runButton, /disabled=""/);

  const runningMarkup = renderTask('running');
  assert.match(runningMarkup, /aria-label="Cancel task: Review the release checklist"/);
  assert.match(runningMarkup, />Cancel task<\/button>/);
  assert.doesNotMatch(runningMarkup, /aria-label="Pause task:/);
  assert.doesNotMatch(runningMarkup, /aria-label="Resume task:/);
});

test('paused tasks expose resume, explain their state, and are excluded from the run-next action', () => {
  const markup = renderTask('paused');
  assert.match(markup, /aria-label="Resume task: Review the release checklist"/);
  assert.match(markup, />Resume<\/button>/);
  assert.match(markup, /This task is saved and will stay paused until you resume it\./);
  assert.match(markup, /<option value="paused">Paused<\/option>/);
  assert.match(buttonOpeningTag(markup, 'Run next task'), /disabled=""/);
});
