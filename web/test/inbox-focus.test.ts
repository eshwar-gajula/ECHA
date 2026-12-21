import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivityCenter, type ActivityInboxItem } from '../src/ui/activity-center';
import { continueTaskAccessibleName, shouldRestoreConfirmationFocus, shouldRestoreInboxFocus } from '../src/ui/inbox-focus';

test('failed Inbox actions restore focus only when the user has not moved elsewhere', () => {
  const body = {} as Element;
  const trigger = {} as Element;
  const other = {} as Element;
  assert.equal(shouldRestoreInboxFocus(body, trigger, body), true);
  assert.equal(shouldRestoreInboxFocus(trigger, trigger, body), true);
  assert.equal(shouldRestoreInboxFocus(null, trigger, body), true);
  assert.equal(shouldRestoreInboxFocus(other, trigger, body), false);
});

test('confirmation focus returns from its controls without stealing focus from another control', () => {
  const body = {} as Element, opener = {} as Element, cancel = {} as Element, other = {} as Element;
  const group = { contains: (element: Element) => element === cancel } as unknown as Element;
  assert.equal(shouldRestoreConfirmationFocus(cancel, opener, group, body), true);
  assert.equal(shouldRestoreConfirmationFocus(body, opener, group, body), true);
  assert.equal(shouldRestoreConfirmationFocus(opener, opener, group, body), true);
  assert.equal(shouldRestoreConfirmationFocus(other, opener, group, body), false);
});

test('answered questions expose distinct accessible continuation names', () => {
  const items: ActivityInboxItem[] = ['Review quarterly budget', 'Review hiring plan'].map((title, index) => ({
    id: `question-${index}`, kind: 'agent-question', title, taskId: `task-${index}`, state: 'answered',
    createdAt: '2026-12-19T10:00:00Z'
  }));
  const html = renderToStaticMarkup(createElement(ActivityCenter, { view: 'inbox', events: [], inboxItems: items,
    tasks: items.map(item => ({ id: item.taskId!, title: item.title, state: 'queued' })), onContinueTask: async () => true }));
  for (const item of items) assert.ok(html.includes(`aria-label="${continueTaskAccessibleName(item.title)}"`));
});
