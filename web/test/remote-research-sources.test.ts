import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, createApi } from '../src/api';
import { RemoteResearchSources, researchSourceError } from '../src/ui/remote-research-sources';

test('research controls start without permission to fetch and disclose remote processing', () => {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache },
    createElement(RemoteResearchSources, { client: createApi('fixture'), projectId: 'project' })));
  assert.match(html, /Public HTTPS source URL/u);
  assert.match(html, /disabled=""/u);
  assert.match(html, /Fetching sends the URL to its host/u);
  assert.doesNotMatch(html, /Confirm fetch and save/u);
});

test('research requests are project-scoped, cancellable and authenticated', async () => {
  const original = globalThis.fetch, controller = new AbortController();
  const calls: Array<{ path: string; options: RequestInit }> = [];
  globalThis.fetch = async (input, options = {}) => {
    calls.push({ path: String(input), options });
    return Response.json({});
  };
  try {
    const client = createApi('fixture');
    await client.researchSources('a/b', controller.signal);
    await client.addResearchSource('a/b', 'https://example.org/page', controller.signal);
    await client.deleteResearchSource('a/b', 'r/1', controller.signal);
    assert.equal(calls[0]?.path, '/v1/projects/a%2Fb/research/sources');
    assert.equal(calls[1]?.options.method, 'POST');
    assert.deepEqual(JSON.parse(String(calls[1]?.options.body)), { url: 'https://example.org/page', consent: true });
    assert.equal(calls[2]?.path, '/v1/projects/a%2Fb/research/sources/r%2F1');
    assert.equal(calls[2]?.options.method, 'DELETE');
    for (const { options } of calls) {
      assert.equal(options.signal, controller.signal);
      assert.equal(new Headers(options.headers).get('authorization'), 'Bearer fixture');
    }
  } finally { globalThis.fetch = original; }
});

test('research errors disclose actionable safe messages', () => {
  assert.match(researchSourceError(new ApiError(403, 'RESEARCH_PRIVACY_DENIED')), /privacy/u);
  assert.match(researchSourceError(new ApiError(422, 'RESEARCH_ACCESS_RESTRICTED')), /requires access/u);
  assert.match(researchSourceError(new ApiError(502, 'RESEARCH_SOURCE_UNAVAILABLE')), /could not be retrieved/u);
  assert.doesNotMatch(researchSourceError(new Error('private details')), /private details/u);
});

test('search requires a separate review and exposes no automatic query submission', () => {
  const cache = new QueryClient();
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache },
    createElement(RemoteResearchSources, { client: createApi('fixture'), projectId: 'project' })));
  assert.match(html, /for="research-search-query"/u);
  assert.match(html, /may forward it to search engines/u);
  assert.match(html, /disabled=""[^>]*>Review search/u);
  assert.doesNotMatch(html, /Confirm search|Research search results/u);
  assert.match(html, /Research objective/u);
  assert.match(html, /Suggestions are prepared locally/u);
  assert.match(html, /disabled=""[^>]*>Prepare search suggestions/u);
});

test('planning uses a local authenticated request before any search disclosure', async () => {
  const original = globalThis.fetch, controller = new AbortController();
  const calls: Array<{ path: string; options: RequestInit }> = [];
  globalThis.fetch = async (input, options = {}) => {
    calls.push({ path: String(input), options });
    return Response.json({ queries: [{ query: 'latency', purpose: 'objective' }] });
  };
  try {
    const result = await createApi('fixture').planResearchSearch('a/b', 'latency', controller.signal);
    assert.equal(result.queries[0]?.query, 'latency');
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.path, '/v1/projects/a%2Fb/research/plan');
    assert.deepEqual(JSON.parse(String(calls[0]?.options.body)), { objective: 'latency' });
    assert.equal(calls[0]?.options.signal, controller.signal);
    assert.equal(new Headers(calls[0]?.options.headers).get('authorization'), 'Bearer fixture');
  } finally { globalThis.fetch = original; }
});

test('local-only projects can prepare and edit queries without enabling external search', () => {
  const cache = new QueryClient();
  cache.setQueryData(['projects', 'project', 'privacy'], { privacy: 'local-only', revision: 1 });
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache },
    createElement(RemoteResearchSources, { client: createApi('fixture'), projectId: 'project' })));
  assert.match(html, /<input id="research-objective"(?![^>]*disabled)/u);
  assert.match(html, /<input id="research-search-query"(?![^>]*disabled)/u);
  assert.match(html, /disabled=""[^>]*>Review search/u);
  assert.doesNotMatch(html, /Confirm search/u);
});

test('search status and consented search use scoped authenticated cancellable requests', async () => {
  const original = globalThis.fetch, controller = new AbortController();
  const calls: Array<{ path: string; options: RequestInit }> = [];
  globalThis.fetch = async (input, options = {}) => {
    calls.push({ path: String(input), options });
    return Response.json({ configured: true, results: [] });
  };
  try {
    const client = createApi('fixture');
    await client.researchSearchStatus('a/b', controller.signal);
    await client.searchResearch('a/b', 'bicycle research', controller.signal);
    assert.equal(calls[0]?.path, '/v1/projects/a%2Fb/research/search/status');
    assert.equal(calls[1]?.path, '/v1/projects/a%2Fb/research/search');
    assert.equal(calls[1]?.options.method, 'POST');
    assert.deepEqual(JSON.parse(String(calls[1]?.options.body)), { query: 'bicycle research', consent: true });
    for (const { options } of calls) {
      assert.equal(options.signal, controller.signal);
      assert.equal(new Headers(options.headers).get('authorization'), 'Bearer fixture');
    }
  } finally { globalThis.fetch = original; }
});
