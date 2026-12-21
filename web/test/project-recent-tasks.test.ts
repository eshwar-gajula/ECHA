import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApi, type Task } from '../src/api';
import { queryKeys } from '../src/query';
import { ProjectRecentTasks, recentProjectTasks } from '../src/ui/project-recent-tasks';

function task(id: string, projectId: string, day: number): Task {
  return { id, projectId, objective: `Task ${id}`, state: 'queued', revision: 0, evidence: 'Private evidence',
    createdAt: '2026-01-01T00:00:00Z', updatedAt: `2026-01-${String(day).padStart(2, '0')}T00:00:00Z` };
}

test('recent tasks are project scoped, sorted without mutating cached data and stable on ties', () => {
  const tasks = [task('a', 'one', 1), task('z', 'two', 9), task('b', 'one', 2), task('c', 'one', 2)];
  assert.deepEqual(recentProjectTasks(tasks, 'one').map(item => item.id), ['c', 'b', 'a']);
  assert.deepEqual(tasks.map(item => item.id), ['a', 'z', 'b', 'c']);
});

test('recent task panel bounds rows and excludes foreign tasks and evidence', () => {
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  query.setQueryData(queryKeys.tasks('one'), [...Array.from({ length: 8 }, (_, i) => task(`a${i}`, 'one', i + 1)), task('foreign', 'two', 20)]);
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: query, children:
    createElement(ProjectRecentTasks, { client: createApi('fixture'), projectId: 'one', onSelectTask() {}, onBrowseTasks() {} }) }));
  assert.equal((html.match(/aria-label="Open task:/gu) ?? []).length, 6);
  assert.match(html, /Open task: Task a7/u);
  assert.match(html, /Browse all tasks/u);
  assert.doesNotMatch(html, /Task foreign|Task a0|Private evidence/u);
  query.clear();
});

test('disconnected task panel does not offer unavailable navigation', () => {
  const query = new QueryClient();
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: query, children:
    createElement(ProjectRecentTasks, { client: null, projectId: 'one', onSelectTask() {}, onBrowseTasks() {} }) }));
  assert.match(html, /Connect to ECHA/u);
  assert.doesNotMatch(html, /Browse all tasks/u);
  query.clear();
});
