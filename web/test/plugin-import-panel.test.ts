import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApi, type PluginImportPreview } from '../src/api.js';
import { PluginImportPanel } from '../src/ui/plugin-import-panel.js';
import { pluginImportTemplate } from '../src/ui/plugin-import-template.js';

test('plugin import offers labelled file and JSON inputs and explicit review', () => {
  const queryClient = new QueryClient();
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: queryClient,
    children: createElement(PluginImportPanel, { projectId: 'project', client: createApi('fixture'), plugins: [] }) }));
  assert.match(html, /aria-labelledby="plugin-import-title"/u);
  assert.match(html, /Choose a JSON file/u);
  assert.match(html, /Plugin manifest JSON/u);
  assert.match(html, /Download example manifest/u);
  assert.match(html, /disabled=""[^>]*>Review manifest/u);
  assert.doesNotMatch(html, /Confirm installation/u);
  queryClient.clear();
});

test('example manifest declares only scoped skill access and no executable code', () => {
  assert.match(pluginImportTemplate.id, /^echa\.user\./u);
  assert.deepEqual(pluginImportTemplate.permissions, ['skills.read']);
  assert.deepEqual(pluginImportTemplate.mcpTools, []);
  assert.equal(pluginImportTemplate.executionMode, 'declarative');
  assert.equal(pluginImportTemplate.skills.length, 1);
});

test('import client sends the reviewed manifest and hash to the selected project', async t => {
  const calls: Array<{ path: string; body: unknown; method?: string }> = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ path: String(input), body: JSON.parse(String(init?.body)), method: init?.method });
    return Response.json({ ok: true });
  });
  const client = createApi('fixture');
  const preview = { manifest: { id: 'echa.user.fixture' }, sha256: 'a'.repeat(64) } as PluginImportPreview;
  await client.previewPluginImport('project/one', preview.manifest);
  await client.importPlugin('project/one', preview, 'update');
  assert.deepEqual(calls, [
    { path: '/v1/projects/project%2Fone/plugins/import/preview', method: 'POST', body: { manifest: preview.manifest } },
    { path: '/v1/projects/project%2Fone/plugins/import', method: 'POST', body: { ...preview, action: 'update' } }
  ]);
});
