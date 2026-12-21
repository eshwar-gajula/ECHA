import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HomeActivityList } from '../src/ui/home-activity-list';
import type { ActivityEvent } from '../src/ui/activity-center';

const events: ActivityEvent[] = [
  { id: 'one', sequence: 2, type: 'task.created', createdAt: '2026-12-18T12:00:00Z' },
  { id: 'two', sequence: 1, type: 'task.completed', createdAt: '2026-12-18T11:00:00Z' }
];

test('Home activity has immediate list semantics and actions before animation loads', () => {
  const html = renderToStaticMarkup(createElement(HomeActivityList, {
    events, renderEvent: event => createElement('button', { type: 'button' }, event.type)
  }));
  assert.match(html, /^<ol class="home-event-list"><li><button/u);
  assert.equal((html.match(/<li>/gu) ?? []).length, 2);
  assert.match(html, /task.created/u);
  assert.match(html, /task.completed/u);
});

test('an empty or replaced activity list does not retain removed event content', () => {
  const render = (items: ActivityEvent[]) => renderToStaticMarkup(createElement(HomeActivityList, {
    events: items, renderEvent: event => event.id
  }));
  assert.equal(render([]), '<ol class="home-event-list"></ol>');
  assert.equal(render([events[1]!]), '<ol class="home-event-list"><li>two</li></ol>');
  assert.doesNotMatch(render([events[1]!]), />one</u);
});
