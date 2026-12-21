import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApi, type ProjectInboxItem } from '../src/api';
import { queryKeys } from '../src/query';
import { pendingProjectDecisions, ProjectPendingDecisions, searchProjectDecisions } from '../src/ui/project-pending-decisions';

const date = '2026-12-01T00:00:00Z';
const review = (id: string): ProjectInboxItem => ({ id, kind: 'task-review', taskId: `task-${id}`, title: `Review ${id}`,
  state: 'verifying', reviewMode: 'workspace-evidence', createdAt: date, updatedAt: date });
const question = (state: 'open' | 'answered' | 'dismissed'): ProjectInboxItem => ({ id: state, kind: 'agent-question', taskId: 'task',
  title: `Question ${state}`, question: 'Sensitive question body', state, revision: 0, createdAt: date, updatedAt: date });

test('only unresolved decisions are included and sorting does not mutate the inbox', () => {
  const items: ProjectInboxItem[] = [question('answered'), review('a'), question('open'), question('dismissed'),
    { id: 'report', kind: 'verified-report', taskId: 't', title: 'Report', state: 'completed', evidence: 'private', createdAt: date, updatedAt: date }];
  assert.deepEqual(pendingProjectDecisions(items).map(item => item.id), ['open', 'a']);
  assert.equal(items[0]?.id, 'answered');
});

test('project decision panel bounds rows and omits private question bodies and other projects', () => {
  const cache = new QueryClient();
  cache.setQueryData(queryKeys.inbox('one'), { items: [...Array.from({ length: 8 }, (_, i) => review(`a${i}`)), question('open')], truncated: true });
  cache.setQueryData(queryKeys.inbox('two'), { items: [review('foreign')], truncated: false });
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache, children:
    createElement(ProjectPendingDecisions, { client: createApi('fixture'), projectId: 'one', onReview() {}, onOpenQuestion() {}, onOpenInbox() {} }) }));
  assert.equal((html.match(/class="project-content-row"/gu) ?? []).length, 6);
  assert.match(html, /Open inbox question: Question open/u);
  assert.match(html, /Open project inbox/u);
  assert.match(html, /9\+/u);
  assert.doesNotMatch(html, /foreign|Sensitive question body/u);
  cache.clear();
});

test('disconnected decision panel has no actionable links', () => {
  const cache = new QueryClient();
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache, children:
    createElement(ProjectPendingDecisions, { client: null, projectId: 'one', onReview() {}, onOpenQuestion() {}, onOpenInbox() {} }) }));
  assert.match(html, /Connect to ECHA/u);
  assert.doesNotMatch(html, /Open project inbox/u);
  cache.clear();
});

test('decision search matches visible titles, task IDs and types without searching private question text', () => {
  const items = pendingProjectDecisions([review('release'), question('open')]);
  assert.deepEqual(searchProjectDecisions(items, 'TASK-release').map(item => item.id), ['release']);
  assert.deepEqual(searchProjectDecisions(items, 'your answer').map(item => item.id), ['open']);
  assert.deepEqual(searchProjectDecisions(items, 'Sensitive question body'), []);
});
