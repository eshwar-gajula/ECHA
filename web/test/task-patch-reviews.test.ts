import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../src/api';
import { TaskPatchReviews } from '../src/ui/task-patch-reviews';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

test('task patch pages use encoded project, task and cursor scope', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = (async (input, init) => {
      assert.equal(String(input), '/v1/projects/project%20%2F1/tasks/task%20%2F2/patch-proposals?cursor=page%20%2F3');
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture');
      return Response.json({ items: [], nextCursor: null });
    }) as typeof fetch;
    assert.deepEqual(await createApi('fixture').taskPatchProposals('project /1', 'task /2', 'page /3'), { items: [], nextCursor: null });
  } finally { globalThis.fetch = original; }
});

test('task patch list exposes an accessible loading region while fetching', () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client, children:
    createElement(TaskPatchReviews, { client: createApi('fixture'), projectId: 'project', taskId: 'task', onReview() {} }) }));
  assert.match(html, /aria-label="Outstanding file proposals"/u);
  assert.match(html, /role="status"[^>]*>Loading proposals/u);
});
