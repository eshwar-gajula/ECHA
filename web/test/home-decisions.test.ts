import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HomeWorkspace, homeDecisionAction } from '../src/ui/home-workspace';
import { ActivityCenter } from '../src/ui/activity-center';
import type { ActivityInboxItem } from '../src/ui/activity-center';

const items: ActivityInboxItem[] = [
  { id: 'question', kind: 'agent-question', title: 'Choose a destination', question: 'Which destination?', state: 'open', createdAt: '2026-01-01T12:00:00Z' },
  { id: 'review', kind: 'patch-review', title: 'Review change', state: 'pending', createdAt: '2026-01-02T12:00:00Z' },
  { id: 'answered', kind: 'agent-question', title: 'Already answered', state: 'answered', createdAt: '2026-01-03T12:00:00Z' },
  { id: 'report', kind: 'verified-report', title: 'Completed report', state: 'resolved', createdAt: '2026-01-04T12:00:00Z' }
];

test('Home displays actionable questions and reviews and excludes resolved updates', () => {
  const noop = () => {};
  const html = renderToStaticMarkup(createElement(HomeWorkspace, {
    projectName: 'Project', tasks: [], events: [], inboxItems: items, loading: false,
    agentActivityLoading: false, onCreateTask: async () => false, onOpenChat: noop, onOpenTasks: noop,
    onOpenActivity: noop, onOpenInbox: noop, onOpenInboxQuestion: noop, onOpenAgents: noop, onReviewInboxItem: noop,
    onRetryAgentActivity: noop, onSelectTask: noop
  }));
  assert.match(html, /2 items need your attention/u);
  assert.match(html, /Which destination\?/u);
  assert.match(html, /Open inbox to answer: Choose a destination/u);
  assert.match(html, /Open review for Review change/u);
  assert.doesNotMatch(html, /Already answered|Completed report/u);
  assert.equal(homeDecisionAction(items[0]!), 'answer');
  assert.equal(homeDecisionAction(items[1]!), 'review');
});

test('Inbox exposes a labelled answer form and connects the question to its input', () => {
  const html = renderToStaticMarkup(createElement(ActivityCenter, {
    view: 'inbox', events: [], tasks: [], inboxItems: items, focusedQuestionId: 'question', onAnswerQuestion: () => true
  }));
  assert.match(html, /aria-label="Answer: Choose a destination"/u);
  assert.match(html, /id="inbox-question-answer-question-question"/u);
  assert.match(html, /aria-describedby="inbox-question-answer-question-question inbox-question-answer-question-hint"/u);
});
