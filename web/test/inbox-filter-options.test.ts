import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivityCenter, type ActivityInboxItem } from '../src/ui/activity-center';
import { inboxFilterCounts, inboxFilterOptions } from '../src/ui/inbox-filter-options';

const items: ActivityInboxItem[] = [
  { id: 'a', kind: 'task-review', title: 'Review release', state: 'pending', createdAt: '2026-12-19' },
  { id: 'b', kind: 'agent-question', title: 'Release question', state: 'open', createdAt: '2026-12-18' },
  { id: 'c', kind: 'agent-question', title: 'Answered release', state: 'answered', createdAt: '2026-12-17' },
  { id: 'd', kind: 'verified-report', title: 'Research report', state: 'completed', createdAt: '2026-12-16' }
];

test('inbox quick filter counts follow search and distinguish decisions from updates', () => {
  assert.deepEqual(inboxFilterCounts(items, [], ''), { all: 4, attention: 2, answered: 1, updates: 1 });
  assert.deepEqual(inboxFilterCounts(items, [], 'research'), { all: 1, attention: 0, answered: 0, updates: 1 });
  assert.deepEqual(inboxFilterCounts(items, [], 'missing'), { all: 0, attention: 0, answered: 0, updates: 0 });
});

test('inbox quick filters expose a labeled group and a single selected button', () => {
  const html = renderToStaticMarkup(createElement(ActivityCenter, { view: 'inbox', events: [], tasks: [], inboxItems: items }));
  assert.match(html, /role="group" aria-label="Show inbox items"/u);
  for (const { label } of inboxFilterOptions) assert.ok(html.includes(label));
  assert.equal((html.match(/aria-pressed="true"/gu) ?? []).length, 1);
  assert.equal((html.match(/aria-pressed="false"/gu) ?? []).length, 3);
  assert.match(html, /Needs your attention <span aria-label="2 items">2<\/span>/u);
});
