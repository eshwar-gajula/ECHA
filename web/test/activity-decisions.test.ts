import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivityDecisions, activityDecisions, INITIAL_ACTIVITY_DECISIONS } from '../src/ui/activity-decisions';
import type { ActivityInboxItem } from '../src/ui/activity-center';

const items: ActivityInboxItem[] = [
  { id: 'old', title: 'Older review', kind: 'task-review', taskId: 'task-a', state: 'pending', createdAt: '2026-12-18T10:00:00Z' },
  { id: 'new', title: 'New review', kind: 'patch-review', taskId: 'task-b', state: 'pending', createdAt: '2026-12-19T10:00:00Z' },
  { id: 'done', title: 'Completed report', kind: 'verified-report', taskId: 'task-c', state: 'completed', createdAt: '2026-12-19T11:00:00Z' },
  { id: 'question', title: 'Question', kind: 'agent-question', taskId: 'task-d', state: 'open', createdAt: '2026-12-19T12:00:00Z' }
];

test('decisions use pending reviews and open questions, newest first, without mutating input', () => {
  assert.deepEqual(activityDecisions(items).map(item => item.id), ['question', 'new', 'old']);
  assert.equal(items[0]?.id, 'old');
});

test('decision cards show only linked task context and expose review without granting approval', () => {
  const html = renderToStaticMarkup(createElement(ActivityDecisions, {
    items, tasks: [{ id: 'task-b', title: 'Release patch', updatedAt: '2026-12-19' }],
    events: [
      { id: 'e1', sequence: 4, type: 'task.started', createdAt: '2026-12-19', payload: { taskId: 'task-b' } },
      { id: 'e2', sequence: 5, type: 'task.completed', createdAt: '2026-12-19', payload: { taskId: 'task-other' } }
    ], onReview: () => {}
  }));
  assert.match(html, /Needs your decision/u);
  assert.match(html, /Review: New review/u);
  assert.match(html, /Release patch/u);
  assert.match(html, /Latest task update/u);
  assert.doesNotMatch(html, /Completed report|Approve/u);
  assert.match(html, /Needs your answer/u);
  assert.doesNotMatch(html, /Review: Question/u);
});

test('open questions have a separate answer navigation and closed questions do not appear', () => {
  const question = items[3]!;
  const html = renderToStaticMarkup(createElement(ActivityDecisions, {
    items: [{ ...question, question: 'Which workspace should be used?' }, { ...question, id: 'closed', state: 'answered' }],
    tasks: [], events: [], onReview: () => {}, onAnswerQuestion: () => {}
  }));
  assert.match(html, /Which workspace should be used/u);
  assert.match(html, /aria-label="Answer question: Question"/u);
  assert.doesNotMatch(html, /Review: Question/u);
});

test('no decision section appears without pending items and non-actionable records have no button', () => {
  const empty = renderToStaticMarkup(createElement(ActivityDecisions, { items: items.slice(2).map(item => ({ ...item, state: 'answered' })), tasks: [], events: [] }));
  assert.equal(empty, '');
  const html = renderToStaticMarkup(createElement(ActivityDecisions, {
    items: [{ ...items[0]!, actionable: false }], tasks: [], events: [], onReview: () => {}
  }));
  assert.match(html, /Older review/u);
  assert.doesNotMatch(html, /<button/u);
});

test('long decision queues show the newest items first and expose an accessible expansion', () => {
  const queue = Array.from({ length: INITIAL_ACTIVITY_DECISIONS + 2 }, (_, index): ActivityInboxItem => ({
    id: `q${index}`, title: `Question ${index}`, kind: 'agent-question', state: 'open',
    createdAt: `2026-12-${String(index + 10).padStart(2, '0')}T00:00:00Z`
  }));
  const html = renderToStaticMarkup(createElement(ActivityDecisions, { items: queue, tasks: [], events: [], onAnswerQuestion: () => {} }));
  assert.match(html, /aria-expanded="false" aria-controls="activity-decision-list"/u);
  assert.match(html, /Show all 7 decisions/u);
  assert.match(html, /Question 6/u);
  assert.doesNotMatch(html, /Question 0|Question 1/u);
  assert.equal((html.match(/class="activity-inbox-card"/gu) ?? []).length, INITIAL_ACTIVITY_DECISIONS);
});
