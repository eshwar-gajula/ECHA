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
