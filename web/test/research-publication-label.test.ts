import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApi, type RemoteResearchSource } from '../src/api';
import { publicationLabel, RemoteResearchSources } from '../src/ui/remote-research-sources';

const base: RemoteResearchSource = { sourceId: '4500000000000000', title: 'Report', url: 'https://example.org/report',
  sha256: 'a'.repeat(64), bytes: 42, fetchedAt: '2026-12-18T10:00:00.000Z', modifiedAt: '2025-01-01T00:00:00.000Z',
  publishedAt: '2024-05-10T00:00:00.000Z', publicationBasis: 'publisher-meta' };

test('publication labels identify publisher metadata and JSON-LD without claiming independent verification', () => {
  assert.equal(publicationLabel(base), 'Publisher-declared publication 2024-05-10 · page metadata');
  assert.equal(publicationLabel({ ...base, publicationBasis: 'article-jsonld' }), 'Publisher-declared publication 2024-05-10 · article JSON-LD');
});

test('unknown, malformed, impossible and future publication dates stay unknown', () => {
  for (const source of [
    { ...base, publishedAt: null }, { ...base, publicationBasis: 'unknown' as const },
    { ...base, publicationBasis: undefined }, { ...base, publishedAt: 'yesterday' },
    { ...base, publishedAt: '2025-02-31T00:00:00.000Z' },
    { ...base, publishedAt: '2027-01-01T00:00:00.000Z' }, { ...base, fetchedAt: 'invalid' }
  ]) assert.equal(publicationLabel(source), 'Publication date unknown');
});

test('saved source renders publication provenance separately from modification time', () => {
  const cache = new QueryClient();
  cache.setQueryData(['projects', 'p', 'remote-research'], { projectId: 'p', sources: [
    { ...base, publicationBasis: 'article-jsonld' }, { ...base, sourceId: '4500000000000001', publishedAt: null, publicationBasis: 'unknown' }
  ] });
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache },
    createElement(RemoteResearchSources, { client: createApi('fixture'), projectId: 'p' })));
  assert.match(html, /Publisher-declared publication 2024-05-10 · article JSON-LD/u);
  assert.match(html, /Publication date unknown/u);
  assert.match(html, /Source modified/u);
});
