import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Task, TaskState } from '../src/api.js';
import { filterWorkspaceTasks, TasksWorkspace } from '../src/ui/tasks-workspace.js';

function task(id: string, objective: string, state: TaskState, day: number): Task {
  return { id, projectId: 'project', objective, state, revision: 1, evidence: null,
    createdAt: '2026-12-01T00:00:00Z', updatedAt: `2026-12-${day}T00:00:00Z` };
}

const tasks = [task('one', 'Review research', 'verifying', 12), task('two', 'Build research index', 'running', 14),
  task('three', 'Archive report', 'completed', 13), task('four', 'Resume research', 'paused', 11)];

test('task search combines status and text and orders results without mutating input', () => {
  assert.deepEqual(filterWorkspaceTasks(tasks, 'all', '  RESEARCH ').map(item => item.id), ['two', 'one', 'four']);
  assert.deepEqual(filterWorkspaceTasks(tasks, 'review', 'research').map(item => item.id), ['one']);
  assert.deepEqual(filterWorkspaceTasks(tasks, 'paused', '').map(item => item.id), ['four']);
  assert.deepEqual(filterWorkspaceTasks(tasks, 'finished', '').map(item => item.id), ['three']);
  assert.deepEqual(filterWorkspaceTasks(tasks, 'active', 'archive'), []);
  assert.deepEqual(tasks.map(item => item.id), ['one', 'two', 'three', 'four']);
});

test('task IDs and explicit sort orders remain compatible with status filters', () => {
  assert.deepEqual(filterWorkspaceTasks(tasks, 'all', '  FOUR ').map(item => item.id), ['four']);
  assert.deepEqual(filterWorkspaceTasks(tasks, 'review', 'one').map(item => item.id), ['one']);
  assert.deepEqual(filterWorkspaceTasks(tasks, 'finished', 'one'), []);
  assert.deepEqual(filterWorkspaceTasks(tasks, 'all', '', 'updated-asc').map(item => item.id), ['four', 'one', 'three', 'two']);
  assert.deepEqual(filterWorkspaceTasks(tasks, 'all', '', 'title').map(item => item.id), ['three', 'two', 'four', 'one']);
  const tied = [task('b', 'Same', 'queued', 12), task('a', 'Same', 'queued', 12)];
  assert.deepEqual(filterWorkspaceTasks(tied, 'all', '', 'title').map(item => item.id), ['a', 'b']);
  assert.deepEqual(filterWorkspaceTasks(tied, 'all', '').map(item => item.id), ['a', 'b']);
});

test('task workspace exposes accessible search, list status and a focusable detail heading', () => {
  const html = renderToStaticMarkup(createElement(TasksWorkspace, { tasks, selectedTaskId: 'one',
    onCreateTask: async () => true, onCancelTask: () => {}, onVerifyTask: async () => true }));
  assert.match(html, /Search tasks<\/span><input[^>]+type="search"/u);
  assert.match(html, /Showing 4 of 4 tasks/u);
  assert.match(html, /id="selected-task-title" tabindex="-1">Review research/u);
  assert.match(html, /data-task-id="one"[^>]+aria-current="true"/u);
});

test('workspace-bound follow-ups explain the required folder and link to settings', () => {
  const followUp: Task = { ...task('followup', 'Continue workspace work', 'queued', 12), requiresInheritedWorkspace: true };
  const html = renderToStaticMarkup(createElement(TasksWorkspace, { tasks: [followUp], selectedTaskId: followUp.id,
    onCreateTask: async () => true, onCancelTask: () => {}, onVerifyTask: async () => true,
    onOpenWorkspaceSettings: () => {} }));
  assert.match(html, /Original workspace required/u);
  assert.match(html, /same workspace as the original task/u);
  assert.match(html, /Open workspace settings/u);
});
