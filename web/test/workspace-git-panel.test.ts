import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkspaceGitPanel } from '../src/ui/workspace-git-panel.js';
import type { createApi } from '../src/api.js';

test('Git panel gives a scoped, accessible empty state without fetching an unbound task', () => {
  let calls = 0;
  const client = { workspaceGitStatus: async () => { calls++; throw new Error('unexpected'); } } as unknown as ReturnType<typeof createApi>;
  const queries = new QueryClient();
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: queries,
    children: createElement(WorkspaceGitPanel, { client, projectId: 'project', taskId: null, taskState: null, scopeGeneration: 1 }) }));
  assert.match(html, /aria-labelledby="workspace-git-title"/u);
  assert.match(html, /Select a task with a bound workspace/u);
  assert.match(html, /disabled=""[^>]*>Refresh status/u);
  assert.equal(calls, 0);
  queries.clear();
});

test('Git status offers file review for deletions and modifications but not conflicts', () => {
  const queries = new QueryClient();
  queries.setQueryData(['workspace-git-status', 'project', 'task', 1, 'running'], {
    branch: 'main', head: 'a'.repeat(40), branches: ['main'], worktreeCount: 1, conflicts: 1, hiddenEntries: 0, stagedEntries: 0,
    entries: [
      { path: 'deleted.ts', index: ' ', working: 'D', conflict: false },
      { path: 'changed.ts', index: ' ', working: 'M', conflict: false },
      { path: 'conflict.ts', index: 'U', working: 'U', conflict: true }
    ]
  });
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: queries,
    children: createElement(WorkspaceGitPanel, { client: {} as ReturnType<typeof createApi>, projectId: 'project', taskId: 'task', taskState: 'running', scopeGeneration: 1 }) }));
  assert.match(html, /deleted\.ts/u);
  assert.match(html, /changed\.ts/u);
  assert.match(html, /Conflict/u);
  assert.equal((html.match(/Review file diff/gu) ?? []).length, 2);
  queries.clear();
});
