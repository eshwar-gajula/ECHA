import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HomeWorkspace } from '../src/ui/home-workspace';

const noop = () => {};
const base = { projectName: 'Project', loading: false, agentActivityLoading: false, inboxItems: [],
  onCreateTask: async () => true, onOpenChat: noop, onOpenTasks: noop, onOpenActivity: noop,
  onOpenInbox: noop, onOpenInboxQuestion: noop, onOpenAgents: noop, onReviewInboxItem: noop,
  onRetryAgentActivity: noop, onSelectTask: noop };

test('Home identifies the task behind an activity and exposes its task action', () => {
  const html = renderToStaticMarkup(createElement(HomeWorkspace, { ...base,
    tasks: [{ id: 'task-1', title: 'Research alternatives', state: 'running', updatedAt: '2026-12-19T12:00:00Z' }],
    events: [{ id: 'event-1', sequence: 1, type: 'task.plan-step-started', createdAt: '2026-12-19T12:01:00Z',
      payload: { taskId: 'task-1', privatePayload: 'untrusted payload' } }] }));
  const activity = html.match(/<ol class="home-event-list">([\s\S]*?)<\/ol>/u)?.[1] ?? '';
  assert.match(activity, /Research alternatives/u);
  assert.match(activity, /aria-label="Open task: Research alternatives"/u);
  assert.doesNotMatch(activity, /untrusted payload/u);
});

test('Home offers the full task workspace when current work exceeds the preview', () => {
  const tasks = Array.from({ length: 4 }, (_, index) => ({ id: `task-${index}`, title: `Task ${index}`,
    state: 'running', updatedAt: '2026-12-19T12:00:00Z' }));
  const html = renderToStaticMarkup(createElement(HomeWorkspace, { ...base, tasks, events: [] }));
  assert.match(html, /View all 4 current tasks/u);
  const work = html.match(/<ul class="home-active-work-list">([\s\S]*?)<\/ul>/u)?.[1] ?? '';
  assert.equal((work.match(/<li>/gu) ?? []).length, 3);
});
