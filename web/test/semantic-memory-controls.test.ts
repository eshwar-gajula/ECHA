import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ApiError, createApi } from '../src/api';
import { SemanticMemoryControls, semanticMemoryDescription } from '../src/ui/semantic-memory-controls';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('semantic memory explains unavailable, missing, stale and ready states', () => {
  assert.match(semanticMemoryDescription({ state: 'missing', configured: false, memories: 3 }), /not configured/u);
  assert.match(semanticMemoryDescription({ state: 'missing', configured: true, memories: 3 }), /No semantic index.*3 active/u);
  assert.match(semanticMemoryDescription({ state: 'stale', configured: true, memories: 3 }), /out of date.*Rebuild/u);
  assert.match(semanticMemoryDescription({ state: 'ready', configured: true, memories: 3, model: 'local-model', dimensions: 768 }),
    /ready.*3 memories.*local-model.*768 dimensions/u);
});

test('semantic memory presents labeled controls and waits for status before permitting operations', () => {
  const html = renderToStaticMarkup(createElement(SemanticMemoryControls, {
    client: createApi('test-token'), projectId: 'project-a', revision: '', onSelect() {}
  }));
  assert.match(html, /aria-labelledby="semantic-memory-title"/u);
  assert.match(html, /role="status">Checking semantic memory/u);
  assert.match(html, /disabled="">Rebuild semantic memory index/u);
  assert.match(html, /for="semantic-memory-query"/u);
  assert.match(html, /disabled="">Search by meaning/u);
  assert.doesNotMatch(html, /test-token/u);
});

test('semantic memory API scopes requests, authenticates and propagates cancellation', async () => {
  const calls: Array<{ path: string; options: RequestInit }> = [];
  const controller = new AbortController();
  globalThis.fetch = (async (input, options = {}) => {
    calls.push({ path: String(input), options });
    return Response.json({ status: { state: 'ready', configured: true, memories: 2 }, memories: [] });
  }) as typeof fetch;
  const api = createApi('test-token');
  await api.semanticMemoryStatus('a/b', controller.signal);
  await api.buildSemanticMemory('a/b', controller.signal);
  await api.searchSemanticMemory('a/b', 'a & b', controller.signal);
  assert.deepEqual(calls.map(call => [call.path, call.options.method ?? 'GET']), [
    ['/v1/projects/a%2Fb/memories/semantic', 'GET'],
    ['/v1/projects/a%2Fb/memories/semantic', 'POST'],
    ['/v1/projects/a%2Fb/memories/semantic/search?q=a%20%26%20b', 'GET']
  ]);
  for (const { options } of calls) {
    assert.equal(options.signal, controller.signal);
    assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer test-token');
    assert.equal(options.cache, 'no-store');
  }
});

test('semantic memory API preserves stale index errors for the UI', async () => {
  globalThis.fetch = (async () => Response.json({ error: 'SEMANTIC_MEMORY_STALE' }, { status: 409 })) as typeof fetch;
  await assert.rejects(createApi('test-token').searchSemanticMemory('project-a', 'query'),
    (error: unknown) => error instanceof ApiError && error.status === 409 && error.code === 'SEMANTIC_MEMORY_STALE');
});
