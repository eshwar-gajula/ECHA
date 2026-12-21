import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivityCenter, type ActivityEvent } from '../src/ui/activity-center.js';
import { activityCategory, activityTaskOptions, filterActivity } from '../src/ui/activity-filters.js';
import { activityEventLabel, activityEventTaskId } from '../src/ui/activity-events.js';

const event = (sequence: number, type: string, payload?: unknown): ActivityEvent => ({
  id: `event-${sequence}`, sequence, type, payload, createdAt: '2026-12-15T10:00:00.000Z'
});
const events = [event(4, 'browser.page-read', { taskId: 'task-a', privateText: 'secret' }),
  event(3, 'task.updated', { id: 'task-b' }), event(2, 'tool.finished', { taskId: 'task-a' }),
  event(1, 'unknown.event', { taskId: 'forged-task' })];
const tasks = [{ id: 'task-a', title: 'Inspect page', updatedAt: events[0]!.createdAt }];

test('activity filters combine category and contract-defined task identity without exposing payloads', () => {
  assert.equal(activityCategory('browser.page-read'), 'browser');
  assert.equal(activityCategory('patch.applied'), 'workspace');
  assert.equal(activityCategory('personal-agent.trigger-fired'), 'agents');
  assert.equal(activityCategory('unknown.event'), 'other');
  assert.deepEqual(filterActivity(events, 'all', '').map(item => item.sequence), [4, 3, 2, 1]);
  assert.deepEqual(filterActivity(events, 'all', 'task-a').map(item => item.sequence), [4, 2]);
  assert.deepEqual(filterActivity(events, 'tools', 'task-a').map(item => item.sequence), [2]);
  assert.deepEqual(filterActivity(events, 'browser', 'task-b'), []);
  assert.deepEqual(filterActivity(events, 'all', 'forged-task'), []);
  assert.deepEqual(activityTaskOptions(events, tasks), [{ id: 'task-a', title: 'Inspect page' }, { id: 'task-b', title: 'Task task-b' }]);
});

test('activity timeline exposes labelled filters and explains the loaded-history scope', () => {
  const markup = renderToStaticMarkup(createElement(ActivityCenter, {
    view: 'activity', events, tasks, inboxItems: [], historyHasMore: true, onLoadOlderActivity: () => {}
  }));
  assert.match(markup, /<label>Update type<select/u);
  assert.match(markup, /<label class="activity-search">Search updates<input type="search"/u);
  assert.match(markup, /<label>Task<select/u);
  assert.match(markup, /<option value="task-a">Inspect page<\/option>/u);
  assert.match(markup, /Filters apply to loaded activity/u);
  assert.match(markup, /Load older activity/u);
  assert.doesNotMatch(markup, /forged-task|privateText|secret/u);
  const inbox = renderToStaticMarkup(createElement(ActivityCenter, { view: 'inbox', events, tasks, inboxItems: [] }));
  assert.doesNotMatch(inbox, /Filter activity timeline/u);
});

test('activity search matches visible labels and task titles within the selected filters', () => {
  assert.deepEqual(filterActivity(events, 'all', '', '  INSPECT PAGE  ', tasks).map(item => item.sequence), [4, 2]);
  assert.deepEqual(filterActivity(events, 'tools', 'task-a', 'inspect page', tasks).map(item => item.sequence), [2]);
  assert.deepEqual(filterActivity(events, 'browser', 'task-b', 'inspect page', tasks), []);
  assert.deepEqual(filterActivity(events, 'all', '', 'privateText', tasks), []);
  assert.deepEqual(filterActivity(events, 'all', '', 'forged-task', tasks), []);
  assert.deepEqual(filterActivity(events, 'all', '', '  ', tasks), events);
});

test('saved project images appear in artifact activity filters and search', () => {
  const images = [event(2, 'image-asset.created', { id: 'image', title: 'Private title' }),
    event(1, 'image-asset.deleted', { id: 'image' })];
  assert.equal(activityCategory('image-asset.created'), 'artifacts');
  assert.deepEqual(filterActivity(images, 'artifacts', '').map(item => item.sequence), [2, 1]);
  assert.deepEqual(filterActivity(images, 'artifacts', '', 'project image saved').map(item => item.sequence), [2]);
  assert.deepEqual(filterActivity(images, 'all', '', 'Private title'), []);
});

test('knowledge, integrations, conversations, desktop and approval events have distinct filters', () => {
  const updates = [event(10, 'memory.corrected', { content: 'private' }), event(9, 'plugin.installed'),
    event(8, 'conversation.archived'), event(7, 'computer.uia-action'),
    event(6, 'approval.granted', { taskId: 'task-a', path: 'private' }),
    event(5, 'patch.approved', { taskId: 'task-b' })];
  for (const [category, sequence] of [['knowledge', 10], ['integrations', 9], ['conversations', 8], ['desktop', 7], ['approvals', 6]] as const) {
    assert.deepEqual(filterActivity(updates, category, '').map(item => item.sequence), [sequence]);
  }
  assert.equal(activityEventLabel('memory.corrected'), 'Memory corrected');
  assert.equal(activityEventLabel('plugin.installed'), 'Plugin installed');
  assert.equal(activityEventTaskId(updates[4]!), 'task-a');
  assert.equal(activityEventTaskId(updates[5]!), 'task-b');
  assert.deepEqual(filterActivity(updates, 'approvals', 'task-a').map(item => item.sequence), [6]);
  const markup = renderToStaticMarkup(createElement(ActivityCenter, { view: 'activity', events: updates, tasks, inboxItems: [] }));
  assert.match(markup, /Knowledge and memory/u);
  assert.match(markup, /Approval granted/u);
  assert.doesNotMatch(markup, /private/u);
});
