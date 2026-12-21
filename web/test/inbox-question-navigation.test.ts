import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivityCenter } from '../src/ui/activity-center';
import { filterInboxItems, inboxFiltersForQuestionNavigation } from '../src/ui/inbox-filters';

test('explicit question navigation reveals its target from any Inbox filter', () => {
  const items = [{ id: 'q1', kind: 'agent-question', title: 'Choose a branch', state: 'open', createdAt: '2026-12-18T10:00:00Z' }];
  assert.equal(filterInboxItems(items, [], 'answered', 'unrelated').length, 0);
  for (const filter of ['all', 'attention', 'answered', 'updates'] as const) {
    const next = inboxFiltersForQuestionNavigation(filter, 'unrelated');
    assert.deepEqual(next, { filter: 'all', search: '' });
    assert.equal(filterInboxItems(items, [], next.filter, next.search)[0]?.id, 'q1');
  }
  assert.deepEqual(inboxFiltersForQuestionNavigation('all', ''), { filter: 'all', search: '' });
});

test('question actions have distinct accessible names for screen-reader navigation', () => {
  const html = renderToStaticMarkup(createElement(ActivityCenter, { view: 'inbox', events: [], tasks: [],
    inboxItems: ['Choose branch', 'Choose release'].map((title, index) => ({ id: `q${index}`, title,
      kind: 'agent-question', state: 'open', createdAt: '2026-12-18T10:00:00Z' })),
    onAnswerQuestion: () => true, onDismissQuestion: () => true }));
  for (const title of ['Choose branch', 'Choose release']) {
    assert.ok(html.includes(`aria-label="Save answer: ${title}"`));
    assert.ok(html.includes(`aria-label="Dismiss question: ${title}"`));
  }
});
