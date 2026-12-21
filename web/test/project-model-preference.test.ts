import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { ApiError, createApi, type Model } from '../src/api';
import { modelSelectionKey, parseProjectModelPreference, projectModelPreferenceQueryOptions, selectProjectModel } from '../src/project-model-preference';
import { ProjectModelPreferenceControl } from '../src/ui/project-model-preference-control';

const local: Model = { id: 'local', providerId: 'ollama', kind: 'local' };
const other: Model = { id: 'other', providerId: 'ollama', kind: 'local' };
const cloud: Model = { id: 'cloud', providerId: 'gateway', kind: 'cloud-gateway' };
const preference = { route: { providerId: 'ollama', model: 'other' }, revision: 2, updatedAt: '2026-12-01T12:00:00Z' };

test('preference parsing rejects malformed routes, revisions and timestamps', () => {
  assert.deepEqual(parseProjectModelPreference(preference), preference);
  assert.deepEqual(parseProjectModelPreference({ route: null, revision: 0, updatedAt: null }), { route: null, revision: 0, updatedAt: null });
  for (const value of [null, [], {}, { ...preference, revision: -1 }, { ...preference, revision: 1.5 },
    { ...preference, revision: 2_147_483_648 }, { ...preference, updatedAt: 'invalid' },
    { ...preference, route: { providerId: ' ollama', model: 'other' } },
    { ...preference, route: { providerId: 'ollama', model: 'a\nb' } }]) {
    assert.throws(() => parseProjectModelPreference(value), /ECHA_INVALID_MODEL_PREFERENCE/u);
  }
});

test('selection respects manual choice, saved route and the privacy-filtered catalog', () => {
  assert.equal(selectProjectModel([local, other], '', preference.route), other);
  assert.equal(selectProjectModel([local, other], modelSelectionKey(local), preference.route), local);
  assert.equal(selectProjectModel([local], '', { providerId: 'gateway', model: 'cloud' }), local);
  assert.equal(selectProjectModel([local, cloud], '', { providerId: 'gateway', model: 'cloud' }), cloud);
  assert.equal(selectProjectModel([], '', preference.route), undefined);
});

test('authenticated preference requests encode project IDs and preserve conflict responses', async () => {
  const original = globalThis.fetch;
  const requests: Array<{ path: string; options: RequestInit | undefined }> = [];
  globalThis.fetch = async (input, options) => {
    requests.push({ path: String(input), options });
    return requests.length === 1 ? Response.json(preference) : Response.json({ error: 'STALE_REVISION' }, { status: 409 });
  };
  try {
    const client = createApi('fixture-token');
    assert.deepEqual(await client.projectModelPreference('a/b'), preference);
    await assert.rejects(client.updateProjectModelPreference('a/b', 2, null, 'local-only'), error => error instanceof ApiError && error.status === 409);
    assert.equal(requests[0]?.path, '/v1/projects/a%2Fb/model-preference');
    assert.equal(new Headers(requests[0]?.options?.headers).get('Authorization'), 'Bearer fixture-token');
    assert.equal(requests[1]?.options?.method, 'PUT');
    assert.deepEqual(JSON.parse(String(requests[1]?.options?.body)), { revision: 2, route: null, privacy: 'local-only' });
  } finally { globalThis.fetch = original; }
});

test('control shows saved unavailable models without changing privacy and isolates query keys', () => {
  const cache = new QueryClient();
  const client = createApi('fixture');
  const options = projectModelPreferenceQueryOptions(client, 'one');
  cache.setQueryData(options.queryKey, { route: { providerId: 'gateway', model: 'cloud' }, revision: 1, updatedAt: null });
  assert.equal(cache.getQueryData(projectModelPreferenceQueryOptions(client, 'two').queryKey), undefined);
  function Fixture() {
    const query = useQuery(options);
    return createElement(ProjectModelPreferenceControl, { client, projectId: 'one', privacy: 'local-only', query, selectedModel: local,
      savedModelAvailable: false, onClearManualSelection() {} });
  }
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache, children: createElement(Fixture) }));
  assert.match(html, /unavailable under the current catalog or privacy mode/u);
  assert.match(html, /Save selected model for project/u);
  assert.match(html, /Use automatic routing/u);
  cache.clear();
});
