import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivityCenter, type ActivityInboxItem } from '../src/ui/activity-center.js';
import { filterInboxItems, needsInboxAttention } from '../src/ui/inbox-filters.js';

const items: ActivityInboxItem[] = [
  { id: 'update', kind: 'personal-agent-notification', title: 'Report finished', state: 'resolved', createdAt: '2026-12-15T12:00:00Z' },
  { id: 'question', kind: 'agent-question', title: 'Choose a branch', question: 'Which branch?', taskId: 'task', state: 'open', createdAt: '2026-12-14T12:00:00Z' },
  { id: 'review', kind: 'patch-review', title: 'Review patch', state: 'pending', createdAt: '2026-12-13T12:00:00Z' },
  { id: 'answer', kind: 'agent-question', title: 'Answered question', state: 'answered', createdAt: '2026-12-12T12:00:00Z' },
  { id: 'dismissed', kind: 'agent-question', title: 'Dismissed question', state: 'dismissed', createdAt: '2026-12-11T12:00:00Z' }
];
const tasks = [{ id: 'task', title: 'Publish release', updatedAt: '2026-12-14T12:00:00Z' }];

test('inbox prioritizes pending decisions and open questions while preserving source data', () => {
  assert.deepEqual(filterInboxItems(items, tasks, 'all', '').map(item => item.id), ['question', 'review', 'update', 'answer', 'dismissed']);
  assert.deepEqual(filterInboxItems(items, tasks, 'attention', '').map(item => item.id), ['question', 'review']);
  assert.equal(needsInboxAttention(items[3]!), false);
  assert.equal(items[0]?.id, 'update');
});

test('inbox search combines visible task names, text and status', () => {
  assert.deepEqual(filterInboxItems(items, tasks, 'attention', '  RELEASE branch ').map(item => item.id), ['question']);
  assert.deepEqual(filterInboxItems(items, tasks, 'answered', '').map(item => item.id), ['answer']);
  assert.deepEqual(filterInboxItems(items, tasks, 'updates', '').map(item => item.id), ['update', 'dismissed']);
  assert.deepEqual(filterInboxItems(items, tasks, 'attention', 'not found'), []);
});

test('inbox exposes accessible search, status filter and contextual review controls', () => {
  const html = renderToStaticMarkup(createElement(ActivityCenter, { view: 'inbox', events: [], tasks,
    inboxItems: items, onReviewApproval: () => {} }));
  assert.match(html, /Filter inbox/u);
  assert.match(html, /Search inbox<input type="search"/u);
  assert.match(html, /Showing 5 of 5 inbox items/u);
  assert.match(html, /aria-label="Review: Review patch"/u);
  assert.ok(html.indexOf('Choose a branch') < html.indexOf('Report finished'));
});
