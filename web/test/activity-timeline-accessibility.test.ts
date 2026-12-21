import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivityCenter, type ActivityEvent } from '../src/ui/activity-center';

const event: ActivityEvent = { id: 'event', sequence: 2, type: 'task.completed',
  createdAt: '2026-12-18T12:00:00Z', payload: { taskId: 'task-123' } };
const task = { id: 'task-123', title: 'Review release notes', updatedAt: event.createdAt };

test('timeline task actions name their destination and history headings support programmatic focus', () => {
  const html = renderToStaticMarkup(createElement(ActivityCenter, {
    view: 'activity', events: [event], tasks: [task], inboxItems: [], historyHasMore: true,
    onLoadOlderActivity() {}, onTaskSelect() {}
  }));
  assert.match(html, /id="event-list-title" tabindex="-1"/u);
  assert.match(html, /<h3 tabindex="-1">/u);
  assert.match(html, /aria-label="Open task: Review release notes"/u);
  assert.match(html, /Load older activity/u);
});

test('unknown task links use a bounded fallback label and no link appears without an action', () => {
  const render = (onTaskSelect?: (id: string) => void) => renderToStaticMarkup(createElement(ActivityCenter, {
    view: 'activity', events: [event], tasks: [], inboxItems: [], onTaskSelect
  }));
  assert.match(render(() => {}), /aria-label="Open task: Task task-123"/u);
  assert.doesNotMatch(render(), /Open task:/u);
});
