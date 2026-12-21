import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApi } from '../src/api';
import { ProjectSkillCatalog } from '../src/ui/project-skill-catalog';

test('skill catalog starts with an accessible explicit load form and no implicit network request', () => {
  const client = new QueryClient();
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client },
    createElement(ProjectSkillCatalog, { client: createApi('test-token'), projectId: 'project-a' })));
  assert.match(html, /Skill catalog/u);
  assert.match(html, /for="skill-workspace-root"/u);
  assert.match(html, /Load catalog/u);
  assert.match(html, /Create project skill/u);
  assert.match(html, /Instructions and resources are loaded only/u);
  assert.equal(client.getQueryCache().getAll().filter(query => query.state.fetchStatus === 'fetching').length, 0);
});

test('skill creation sends the reviewed workspace fingerprint with authenticated content', async () => {
  const original = globalThis.fetch;
  const calls: Array<{ path: string; options?: RequestInit }> = [];
  globalThis.fetch = (async (input, options) => {
    calls.push({ path: String(input), options });
    return Response.json({ name: 'review', sha256: 'a'.repeat(64), workspaceRoot: 'C:\\Workspace', fingerprint: 'b'.repeat(64) });
  }) as typeof fetch;
  try {
    const client = createApi('test-token');
    const workspace = await client.projectSkillAuthoringWorkspace('project');
    await client.createProjectSkillSource('project', 'review', 'source', workspace.fingerprint);
    assert.equal(calls[0]?.path, '/v1/projects/project/skills/authoring-workspace');
    assert.equal(calls[1]?.path, '/v1/projects/project/skills/review/source');
    assert.equal(calls[1]?.options?.method, 'POST');
    assert.equal(new Headers(calls[1]?.options?.headers).get('authorization'), 'Bearer test-token');
    assert.deepEqual(JSON.parse(String(calls[1]?.options?.body)), { content: 'source', expectedWorkspaceFingerprint: 'b'.repeat(64) });
  } finally { globalThis.fetch = original; }
});

test('skill catalog sends authorized workspace in a cancellable authenticated request body', async () => {
  const original = globalThis.fetch;
  const controller = new AbortController();
  let path = '', options: RequestInit | undefined;
  globalThis.fetch = (async (input, init) => { path = String(input); options = init; return Response.json({ skills: [] }); }) as typeof fetch;
  try {
    await createApi('test-token').projectSkillCatalog('a/b', 'C:\\Private Workspace', controller.signal);
    assert.equal(path, '/v1/projects/a%2Fb/skills/catalog');
    assert.equal(options?.method, 'POST');
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer test-token');
    assert.equal(options?.signal, controller.signal);
    assert.equal(options?.cache, 'no-store');
    assert.deepEqual(JSON.parse(String(options?.body)), { workspaceRoot: 'C:\\Private Workspace' });
  } finally { globalThis.fetch = original; }
});
