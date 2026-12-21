import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TaskFilters, type TaskFilter } from '../src/ui/task-filters';

const render = (search: string, filter: TaskFilter) => renderToStaticMarkup(createElement(TaskFilters, {
  search, filter, onSearch() {}, onFilter() {}, onClear() {}
}));

test('task filters expose labelled search and status controls', () => {
  const html = render('', 'all');
  assert.match(html, /<label class="tasks-search" for="task-search"/u);
  assert.match(html, /Search tasks/u);
  assert.match(html, /Filter tasks/u);
  assert.match(html, /type="search"/u);
  assert.doesNotMatch(html, /Reset search, filters and sort/u);
});

test('clear action is available for either search or status filters', () => {
  assert.match(render('release', 'all'), /Reset search, filters and sort/u);
  assert.match(render('', 'review'), /Reset search, filters and sort/u);
  assert.doesNotMatch(render('  ', 'all'), /Reset search, filters and sort/u);
  assert.match(render('', 'review'), /value="review" selected/u);
});

test('task sort is labelled and exposes each supported order', () => {
  const html = renderToStaticMarkup(createElement(TaskFilters, { search: '', filter: 'all', sort: 'updated-asc',
    onSearch() {}, onFilter() {}, onSort() {}, onClear() {} }));
  assert.match(html, /Sort tasks/u);
  assert.match(html, /value="updated-asc" selected=""/u);
  assert.match(html, /Recently updated/u);
  assert.match(html, /Task name/u);
  assert.match(html, /Find by task name or ID/u);
});
