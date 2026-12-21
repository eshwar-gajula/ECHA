import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, createApi } from '../src/api';
import { parseProjectRepositoryBinding, projectRepositoryBindingQueryOptions } from '../src/project-repository-binding';
import { ProjectRepositoryControl } from '../src/ui/project-repository-control';

const binding = { configured: true, name: 'example', revision: 2, updatedAt: '2026-12-19T12:00:00Z' };

test('repository binding response accepts bounded display names and rejects paths and invalid states', () => {
  assert.deepEqual(parseProjectRepositoryBinding(binding), binding);
  assert.deepEqual(parseProjectRepositoryBinding({ configured: false, name: null, revision: 0, updatedAt: null }),
    { configured: false, name: null, revision: 0, updatedAt: null });
  for (const value of [null, [], {}, { ...binding, name: 'C:\\private' }, { ...binding, name: '../secret' },
    { ...binding, name: 'bad\nname' }, { ...binding, configured: false }, { ...binding, revision: -1 },
    { ...binding, updatedAt: 'bad' }]) {
    assert.throws(() => parseProjectRepositoryBinding(value), /ECHA_INVALID_REPOSITORY_BINDING/u);
  }
});

test('repository API requests are scoped, authenticated and retain conflict status', async () => {
  const original = globalThis.fetch;
  const requests: Array<{ path: string; options: RequestInit | undefined }> = [];
  globalThis.fetch = async (input, options) => {
    requests.push({ path: String(input), options });
    return requests.length === 1 ? Response.json(binding) :
      Response.json({ error: 'REPOSITORY_BINDING_CONFLICT' }, { status: 409 });
  };
  try {
    const client = createApi('fixture-token');
    assert.deepEqual(await client.projectRepositoryBinding('a/b'), binding);
    await assert.rejects(client.saveProjectRepositoryBinding('a/b', { workspaceRoot: null, revision: 2 }),
      error => error instanceof ApiError && error.status === 409 && error.code === 'REPOSITORY_BINDING_CONFLICT');
    assert.equal(requests[0]?.path, '/v1/projects/a%2Fb/repository-binding');
    assert.equal(new Headers(requests[0]?.options?.headers).get('Authorization'), 'Bearer fixture-token');
    assert.equal(requests[1]?.options?.method, 'PUT');
    assert.deepEqual(JSON.parse(String(requests[1]?.options?.body)), { workspaceRoot: null, revision: 2 });
  } finally { globalThis.fetch = original; }
});

test('repository controls render the selected project and isolate query caches', () => {
  const cache = new QueryClient(), client = createApi('fixture');
  cache.setQueryData(projectRepositoryBindingQueryOptions(client, 'a').queryKey, binding);
  assert.equal(cache.getQueryData(projectRepositoryBindingQueryOptions(client, 'b').queryKey), undefined);
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache,
    children: createElement(ProjectRepositoryControl, { client, projectId: 'a' }) }));
  assert.match(html, /Connected repository: example/u);
  assert.match(html, /Disconnect repository/u);
  assert.match(html, /<label[^>]*>Repository folder<\/label>/u);
  cache.clear();
});
