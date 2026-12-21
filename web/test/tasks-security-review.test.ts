import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TasksWorkspace } from '../src/ui/tasks-workspace';
import type { Task } from '../src/api';

const task = { id: 'task-1', objective: 'Review source', state: 'queued', revision: 0,
  createdAt: '2026-12-15T00:00:00Z', updatedAt: '2026-12-15T00:00:00Z' } as Task;
const props = { tasks: [task], onCreateTask: async () => true, onCancelTask: () => {},
  onVerifyTask: async () => true, onSecurityReview: () => {} };

test('security review requires a configured workspace and explicit consent', () => {
  const missing = renderToStaticMarkup(createElement(TasksWorkspace, props));
  assert.match(missing, /Configure the workspace folder/);
  assert.doesNotMatch(missing, /Run authorized review/);
  const configured = renderToStaticMarkup(createElement(TasksWorkspace, { ...props, securityWorkspaceRoot: 'C:\\workspace' }));
  assert.match(configured, /I authorize a read-only security review/);
  assert.match(configured, /disabled=""[^>]*>Run authorized review/);
  const finished = renderToStaticMarkup(createElement(TasksWorkspace, { ...props, tasks: [{ ...task, state: 'completed' }], securityWorkspaceRoot: 'C:\\workspace' }));
  assert.doesNotMatch(finished, /Run authorized review/);
});
