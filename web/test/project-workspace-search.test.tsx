import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { filterProjectWorkspaces, ProjectWorkspaceSearch } from '../src/ui/project-workspace-search';

const projects = [
  { id: 'alpha-123', name: 'Research workspace', createdAt: '2026-12-01T00:00:00Z' },
  { id: 'beta-456', name: 'Development', createdAt: '2026-12-02T00:00:00Z' }
];

test('workspace search matches names and IDs without mutating the source order', () => {
  assert.deepEqual(filterProjectWorkspaces(projects, '  RESEARCH '), [projects[0]]);
  assert.deepEqual(filterProjectWorkspaces(projects, '456'), [projects[1]]);
  assert.deepEqual(filterProjectWorkspaces(projects, 'missing'), []);
  assert.deepEqual(filterProjectWorkspaces(projects, '  '), projects);
  assert.equal(projects.length, 2);
});

test('workspace search exposes a labelled search, count and clear action', () => {
  const html = renderToStaticMarkup(createElement(ProjectWorkspaceSearch, { search: 'research', count: 1, total: 2, onSearch: () => {} }));
  assert.match(html, /for="project-workspace-search"/u);
  assert.match(html, /type="search"/u);
  assert.match(html, /role="status"/u);
  assert.match(html, /Showing 1 of 2 project workspaces/u);
  assert.match(html, /Clear search/u);
});
