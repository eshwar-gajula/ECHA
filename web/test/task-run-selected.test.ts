import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Task, TaskState } from '../src/api';
import { TasksWorkspace } from '../src/ui/tasks-workspace';

const task: Task = { id: 'selected', projectId: 'project', objective: 'Inspect selected work', state: 'queued', revision: 1,
  evidence: null, createdAt: '2026-12-13T00:00:00Z', updatedAt: '2026-12-13T00:00:00Z' };

function render(state: TaskState, options: { disabled?: boolean; runningTask?: boolean; noRunner?: boolean } = {}) {
  return renderToStaticMarkup(createElement(TasksWorkspace, { tasks: [{ ...task, state }], selectedTaskId: task.id,
    onCreateTask: async () => true, onCancelTask: () => {}, onVerifyTask: async () => true,
    onRunNext: options.noRunner ? undefined : () => {}, disabled: options.disabled, runningTask: options.runningTask }));
}

function selectedButton(html: string) {
  return html.match(/<button[^>]*aria-label="Run selected task: Inspect selected work"[^>]*>/u)?.[0];
}

test('only a queued task exposes the selected-run action with an explanation', () => {
  const queued = render('queued');
  assert.ok(selectedButton(queued));
  assert.doesNotMatch(selectedButton(queued)!, /disabled=""/u);
  assert.match(queued, /aria-describedby="task-run-selected-help"/u);
  assert.match(queued, /Individual tool approvals still apply/u);
  for (const state of ['paused', 'running', 'waiting', 'verifying', 'completed', 'failed', 'blocked', 'cancelled', 'recovering'] as const) {
    assert.equal(selectedButton(render(state)), undefined, state);
  }
  assert.equal(selectedButton(render('queued', { noRunner: true })), undefined);
});

test('selected-run action is disabled when the workspace or runner is unavailable', () => {
  assert.match(selectedButton(render('queued', { disabled: true }))!, /disabled=""/u);
  assert.match(selectedButton(render('queued', { runningTask: true }))!, /disabled=""/u);
});
