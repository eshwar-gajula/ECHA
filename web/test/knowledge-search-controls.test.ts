import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApi } from '../src/api';
import { KnowledgeSearchControls, semanticKnowledgeKey, semanticStatusDescription, shouldRestoreIndexFocus } from '../src/ui/knowledge-search-controls';

test('index build focus recovery leaves a user-selected control alone', () => {
  const trigger = {}, body = {}, other = {};
  assert.equal(shouldRestoreIndexFocus(trigger, trigger, body), true);
  assert.equal(shouldRestoreIndexFocus(body, trigger, body), true);
  assert.equal(shouldRestoreIndexFocus(null, trigger, body), true);
  assert.equal(shouldRestoreIndexFocus(other, trigger, body), false);
});

test('semantic status describes configured, missing, stale and ready indexes', () => {
  assert.match(semanticStatusDescription({ state: 'missing', configured: false }), /not configured/u);
  assert.match(semanticStatusDescription({ state: 'missing', configured: true }), /not been built/u);
  assert.match(semanticStatusDescription({ state: 'stale', configured: true }), /out of date/u);
  assert.match(semanticStatusDescription({ state: 'ready', configured: true, model: 'local', dimensions: 768, chunks: 4 }), /local.*768 dimensions.*4 chunks/u);
  assert.notDeepEqual(semanticKnowledgeKey('a'), semanticKnowledgeKey('b'));
});

test('search controls expose labeled inputs and prevent semantic use before status is available', () => {
  const client = new QueryClient();
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(KnowledgeSearchControls, {
    client: createApi('fixture'), projectId: 'a', query: '', mode: 'lexical', busy: false, hasDocuments: true,
    onQueryChange() {}, onModeChange() {}, onSearch() {}
  })));
  assert.match(html, /for="knowledge-query"/u);
  assert.match(html, /for="knowledge-search-mode"/u);
  assert.match(html, /role="status"[^>]*>Checking semantic index/u);
  assert.match(html, /<option value="semantic" disabled=""/u);
  assert.match(html, /disabled=""[^>]*>Build semantic index/u);
});

test('semantic API uses encoded project/query, authenticated requests and cancellation', async () => {
  const original = globalThis.fetch;
  const calls: Array<{ path: string; options: RequestInit }> = [];
  const controller = new AbortController();
  globalThis.fetch = async (input, options = {}) => {
    calls.push({ path: String(input), options });
    return new Response(JSON.stringify({ status: { state: 'ready', configured: true }, results: [], staleCount: 0, needsSync: false }),
      { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const api = createApi('fixture');
    await api.knowledgeSemanticStatus('a/b', controller.signal);
    await api.buildKnowledgeSemantic('a/b', controller.signal);
    await api.searchKnowledge('a/b', 'a & b', 'semantic', controller.signal);
    await api.searchKnowledge('a/b', 'a & b', 'lexical', controller.signal);
    assert.match(calls[0]!.path, /\/a%2Fb\/knowledge\/semantic$/u);
    assert.equal(calls[1]!.options.method, 'POST');
    assert.match(calls[2]!.path, /q=a%20%26%20b&mode=semantic$/u);
    assert.match(calls[3]!.path, /q=a%20%26%20b$/u);
    for (const { options } of calls) {
      assert.equal(options.signal, controller.signal);
      assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer fixture');
    }
  } finally { globalThis.fetch = original; }
});
