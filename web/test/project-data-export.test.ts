import { randomUUID } from 'node:crypto';
const fixtureToken = randomUUID();
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ApiError, createApi } from '../src/api';
import { ProjectDataExport } from '../src/ui/project-data-export';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('project export authenticates without putting credentials in the URL and supports cancellation', async () => {
  const controller = new AbortController();
  globalThis.fetch = (async (input, init) => {
    assert.equal(input, '/v1/projects/a%2Fb/export');
    assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${fixtureToken}`);
    assert.equal(init?.cache, 'no-store');
    assert.equal(init?.signal, controller.signal);
    return Response.json({ schemaVersion: 1, project: { id: 'a/b' } });
  }) as typeof fetch;
  const result = await createApi(fixtureToken).exportProject('a/b', controller.signal);
  assert.equal(result.fileName, 'echa-project-export.json');
  assert.equal(JSON.parse(await result.blob.text()).project.id, 'a/b');
});

test('project export rejects invalid, cross-project and oversized responses', async () => {
  const client = createApi(fixtureToken);
  for (const response of [
    Response.json({ schemaVersion: 1, project: { id: 'other' } }),
    Response.json({ schemaVersion: 2, project: { id: 'project' } }),
    new Response('not json', { headers: { 'content-type': 'application/json' } }),
    new Response('plain text'),
    new Response(new Uint8Array(16 * 1024 * 1024 + 1), { headers: { 'content-type': 'application/json' } })
  ]) {
    globalThis.fetch = (async () => response) as typeof fetch;
    await assert.rejects(client.exportProject('project'), (error: unknown) => error instanceof ApiError && error.code === 'PROJECT_EXPORT_INVALID');
  }
});

test('project export preserves server failure status and exposes an accessible disclosure', async () => {
  globalThis.fetch = (async () => Response.json({ error: 'PROJECT_EXPORT_TOO_LARGE' }, { status: 413 })) as typeof fetch;
  await assert.rejects(createApi(fixtureToken).exportProject('project'), (error: unknown) => error instanceof ApiError && error.status === 413);
  const html = renderToStaticMarkup(createElement(ProjectDataExport, { client: null, projectId: 'project' }));
  assert.match(html, /aria-labelledby="project-data-export-title"/);
  assert.match(html, /unencrypted/);
  assert.match(html, /personal agent profiles and memory notes, schedules, triggers, execution summaries, settings, artifact versions, attachment metadata/);
  assert.match(html, /attachment files, absolute workspace paths, background execution grants and operational credentials are excluded/);
  assert.match(html, /disabled=""/);
});
