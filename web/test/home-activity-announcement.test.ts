import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HomeActivityAnnouncement, homeAnnouncementSince, newHomeActivity } from '../src/ui/home-activity-announcement';
import { HomeWorkspace } from '../src/ui/home-workspace';
import type { ActivityEvent } from '../src/ui/activity-center';

const events: ActivityEvent[] = [
  { id: 'one', sequence: 1, type: 'task.created', createdAt: '2026-12-18T10:00:00Z' },
  { id: 'two', sequence: 2, type: 'task.completed', createdAt: '2026-12-18T11:00:00Z', payload: { secret: 'private-value' } },
  { id: 'three', sequence: 3, type: 'task.started', createdAt: '2026-12-18T12:00:00Z' }
];

test('Home announces only new events using safe labels and the most recent sequence', () => {
  assert.equal(newHomeActivity(new Set(['one', 'two', 'three']), events), '');
  const single = newHomeActivity(new Set(['one', 'three']), events);
  assert.match(single, /^New activity: .+\.$/u);
  assert.doesNotMatch(single, /private-value/u);
  const batch = newHomeActivity(new Set(['one']), events);
  assert.match(batch, /^2 new activity updates\. Latest: .+\.$/u);
  assert.equal(batch.split('Latest: ')[1], newHomeActivity(new Set(['one', 'two']), events).slice('New activity: '.length));
});

test('consecutive events with the same label retain distinct announcement identities', () => {
  const first = { ...events[0]!, sequence: 10 };
  const second = { ...first, id: 'another', sequence: 11 };
  const initial = homeAnnouncementSince(9, [first]);
  const next = homeAnnouncementSince(10, [second, first]);
  assert.equal(initial?.text, next?.text);
  assert.equal(initial?.sequence, 10);
  assert.equal(next?.sequence, 11);
  assert.equal(homeAnnouncementSince(11, [second, first]), null);
  assert.equal(homeAnnouncementSince(11, []), null);
});

test('Home provides a polite live region and names task links by their real task', () => {
  const live = renderToStaticMarkup(createElement(HomeActivityAnnouncement, { events, loading: false }));
  assert.match(live, /role="status" aria-live="polite" aria-atomic="true"/u);
  assert.doesNotMatch(live, /private-value|New activity/u);
  const noop = () => {};
  const html = renderToStaticMarkup(createElement(HomeWorkspace, {
    projectName: 'Project', tasks: [{ id: 'task-1', title: 'Investigate release', state: 'running', updatedAt: '2026-12-18T12:00:00Z' }],
    events: [{ ...events[0]!, payload: { taskId: 'task-1' } }], inboxItems: [], loading: false, agentActivityLoading: false,
    onCreateTask: async () => false, onOpenChat: noop, onOpenTasks: noop, onOpenActivity: noop, onOpenInbox: noop,
    onOpenInboxQuestion: noop, onOpenAgents: noop, onReviewInboxItem: noop, onRetryAgentActivity: noop, onSelectTask: noop
  }));
  assert.match(html, /aria-label="Open task: Investigate release"/u);
  assert.match(html, />View all activity</u);
  assert.match(html, />View all tasks</u);
});
