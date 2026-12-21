import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TaskFilters, type TaskSort } from '../src/ui/task-filters';

test('task toolbar offers a reset when only the sort has changed', () => {
  const render = (sort: TaskSort, search = '') => renderToStaticMarkup(createElement(TaskFilters, {
    sort, search, filter: 'all', onSort() {}, onSearch() {}, onFilter() {}, onClear() {}
  }));
  assert.doesNotMatch(render('updated-desc'), /Reset search, filters and sort/u);
  assert.match(render('title'), /Reset search, filters and sort/u);
  assert.match(render('updated-asc'), /Reset search, filters and sort/u);
  assert.match(render('updated-desc', 'work'), /Reset search, filters and sort/u);
});
