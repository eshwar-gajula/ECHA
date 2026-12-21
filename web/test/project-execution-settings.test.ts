import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, createApi } from '../src/api';
import { parseProjectExecutionSettings, projectExecutionSettingsQueryOptions } from '../src/project-execution-settings';
import { ProjectExecutionSettingsControl } from '../src/ui/project-execution-settings-control';

const settings = { maxSteps: 8, revision: 3, updatedAt: '2026-12-18T12:00:00Z' };

test('execution settings validate bounded steps and revisions', () => {
  assert.deepEqual(parseProjectExecutionSettings(settings), settings);
  for (const value of [null, [], {}, { ...settings, maxSteps: 0 }, { ...settings, maxSteps: 13 },
    { ...settings, maxSteps: 1.5 }, { ...settings, revision: -1 }, { ...settings, updatedAt: 'invalid' }]) {
    assert.throws(() => parseProjectExecutionSettings(value), /ECHA_INVALID_EXECUTION_SETTINGS/u);
  }
});

test('execution settings requests preserve project scope and revision conflicts', async () => {
  const original = globalThis.fetch;
  const requests: Array<{ path: string; options: RequestInit | undefined }> = [];
  globalThis.fetch = async (input, options) => {
    requests.push({ path: String(input), options });
    return requests.length === 1 ? Response.json(settings) : Response.json({ error: 'REVISION_CONFLICT' }, { status: 409 });
  };
  try {
    const client = createApi('fixture-token');
    assert.deepEqual(await client.projectExecutionSettings('a/b'), settings);
    await assert.rejects(client.saveProjectExecutionSettings('a/b', { maxSteps: 4, revision: 3 }), error => error instanceof ApiError && error.status === 409);
    assert.equal(requests[0]?.path, '/v1/projects/a%2Fb/execution-settings');
    assert.equal(new Headers(requests[0]?.options?.headers).get('Authorization'), 'Bearer fixture-token');
    assert.equal(requests[1]?.options?.method, 'PUT');
    assert.deepEqual(JSON.parse(String(requests[1]?.options?.body)), { maxSteps: 4, revision: 3 });
  } finally { globalThis.fetch = original; }
});

test('execution budget control renders labelled choices and isolates projects', () => {
  const cache = new QueryClient(), client = createApi('fixture');
  cache.setQueryData(projectExecutionSettingsQueryOptions(client, 'a').queryKey, settings);
  assert.equal(cache.getQueryData(projectExecutionSettingsQueryOptions(client, 'b').queryKey), undefined);
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache,
    children: createElement(ProjectExecutionSettingsControl, { client, projectId: 'a' }) }));
  assert.match(html, /<label[^>]*>Maximum turns per plan step<\/label>/u);
  assert.match(html, /value="8" selected/u);
  assert.match(html, /value="12"/u);
  cache.clear();
});
