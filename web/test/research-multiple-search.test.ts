import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApi } from '../src/api';
import { ResearchMultipleSearch, researchResultOrigin } from '../src/ui/research-multiple-search';

const plan = { queries: [{ query: 'Latency', purpose: 'objective' as const }, { query: 'Network delay', purpose: 'focused' as const }] };

test('result origins are displayed without credentials or non-HTTPS destinations', () => {
  assert.equal(researchResultOrigin('https://EXAMPLE.org/article'), 'https://example.org');
  assert.equal(researchResultOrigin('https://example.org/other'), 'https://example.org');
  assert.equal(researchResultOrigin('https://user:pass@example.org/article'), null);
  assert.equal(researchResultOrigin('http://example.org/article'), null);
  assert.equal(researchResultOrigin('invalid'), null);
});

test('deep search shows editable reviewed candidates and respects unavailable privacy', () => {
  const html = renderToStaticMarkup(createElement(ResearchMultipleSearch, {
    client: createApi('fixture'), projectId: 'p', plan, allowed: false, onReview() {}
  }));
  assert.match(html, /Deep search/u);
  assert.match(html, /Latency/u);
  assert.match(html, /Network delay/u);
  assert.match(html, /disabled/u);
  assert.doesNotMatch(html, /Confirm deep search/u);
});

test('multi-search client sends only reviewed queries and forwards cancellation', async () => {
  const original = globalThis.fetch;
  let path = '', body: unknown, options: RequestInit | undefined;
  globalThis.fetch = async (input, init) => {
    path = String(input); options = init; body = JSON.parse(String(init?.body));
    return Response.json({ queries: [], results: [] });
  };
  try {
    const signal = new AbortController().signal;
    await createApi('fixture').searchResearchMultiple('a/b', ['Latency', 'Network delay'], signal);
    assert.equal(path, '/v1/projects/a%2Fb/research/search/multiple');
    assert.deepEqual(body, { queries: ['Latency', 'Network delay'], consent: true });
    assert.equal(options?.signal, signal);
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer fixture');
  } finally { globalThis.fetch = original; }
});
