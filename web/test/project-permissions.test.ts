import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, createApi } from '../src/api';
import { parseProjectPermissions, projectPermissionsQueryOptions } from '../src/project-permissions';
import { ProjectPermissionsControl } from '../src/ui/project-permissions-control';

const policy = { workspaceWrites: 'approval-required', terminal: 'enabled', revision: 2, updatedAt: '2026-12-18T12:00:00Z' } as const;

test('project permissions reject malformed policy responses', () => {
  assert.deepEqual(parseProjectPermissions(policy), policy);
  for (const value of [null, [], {}, { ...policy, workspaceWrites: 'unrestricted' }, { ...policy, terminal: true },
    { ...policy, revision: -1 }, { ...policy, revision: 2_147_483_648 }, { ...policy, updatedAt: 'invalid' }]) {
    assert.throws(() => parseProjectPermissions(value), /ECHA_INVALID_PROJECT_PERMISSIONS/u);
  }
});

test('permissions client scopes authenticated requests and preserves revision conflicts', async () => {
  const original = globalThis.fetch;
  const requests: Array<{ path: string; options: RequestInit | undefined }> = [];
  globalThis.fetch = async (input, options) => {
    requests.push({ path: String(input), options });
    return requests.length === 1 ? Response.json(policy) : Response.json({ error: 'REVISION_CONFLICT' }, { status: 409 });
  };
  try {
    const client = createApi('fixture-token');
    assert.deepEqual(await client.projectPermissions('a/b'), policy);
    await assert.rejects(client.saveProjectPermissions('a/b', { workspaceWrites: 'disabled', terminal: 'enabled', revision: 2 }),
      error => error instanceof ApiError && error.status === 409);
    assert.equal(requests[0]?.path, '/v1/projects/a%2Fb/permissions');
    assert.equal(new Headers(requests[0]?.options?.headers).get('Authorization'), 'Bearer fixture-token');
    assert.equal(requests[1]?.options?.method, 'PUT');
    assert.deepEqual(JSON.parse(String(requests[1]?.options?.body)), { workspaceWrites: 'disabled', terminal: 'enabled', revision: 2 });
  } finally { globalThis.fetch = original; }
});

test('permission controls render accessible saved values and isolate project caches', () => {
  const cache = new QueryClient();
  const client = createApi('fixture');
  cache.setQueryData(projectPermissionsQueryOptions(client, 'a').queryKey, policy);
  assert.equal(cache.getQueryData(projectPermissionsQueryOptions(client, 'b').queryKey), undefined);
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache,
    children: createElement(ProjectPermissionsControl, { client, projectId: 'a' }) }));
  assert.match(html, /Project permissions/u);
  assert.match(html, /<label[^>]*>Workspace changes<\/label>/u);
  assert.match(html, /<label[^>]*>Terminal access<\/label>/u);
  assert.match(html, /Workspace changes always require approval/u);
  cache.clear();
});
