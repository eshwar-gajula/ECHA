import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivityCenter, type ActivityEvent } from '../src/ui/activity-center.js';
import { pauseActivityTimeline, pendingActivityCount } from '../src/ui/activity-timeline-pause.js';

const event = (sequence: number): ActivityEvent => ({ id: `event-${sequence}`, sequence, type: 'task.updated', createdAt: '2026-12-20T00:00:00Z' });

test('paused timeline is a stable snapshot and counts only unique newer loaded updates', () => {
  const loaded = [event(5), event(4)];
  const paused = pauseActivityTimeline(loaded);
  loaded.unshift(event(7), event(6), event(6));
  assert.deepEqual(paused.events.map(item => item.sequence), [5, 4]);
  assert.equal(paused.lastSequence, 5);
  assert.equal(pendingActivityCount(loaded, paused.lastSequence), 2);
  assert.equal(pendingActivityCount([event(3), event(4)], paused.lastSequence), 0);
  assert.equal(pendingActivityCount([event(1)], pauseActivityTimeline([]).lastSequence), 1);
});

test('Activity exposes an accessible timeline pause control while Inbox stays independent', () => {
  const props = { events: [event(1)], tasks: [], inboxItems: [] };
  const activity = renderToStaticMarkup(createElement(ActivityCenter, { ...props, view: 'activity' }));
  const inbox = renderToStaticMarkup(createElement(ActivityCenter, { ...props, view: 'inbox' }));
  assert.match(activity, /<button[^>]*>Pause timeline updates<\/button>/u);
  assert.doesNotMatch(inbox, /Pause timeline updates/u);
});
