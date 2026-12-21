import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApi, type RemoteResearchSource, type ResearchComparison } from '../src/api';
import { comparisonVersionsMatch, publicationLabel, ResearchComparisonPanel } from '../src/ui/research-comparison';

const hash = 'a'.repeat(64), otherHash = 'b'.repeat(64);
const source: RemoteResearchSource = { sourceId: '4500000000000000', sha256: hash, title: 'Report', url: 'https://example.org/report',
  bytes: 100, fetchedAt: '2026-01-01T00:00:00.000Z', modifiedAt: null, publishedAt: null };
const report: ResearchComparison = { sources: [{ sourceId: source.sourceId, sha256: hash, origin: 'https://example.org',
  publication: { date: null, basis: 'unknown' }, fetchedAt: source.fetchedAt, modifiedAt: null, observations: [] }],
  disagreements: [], sharedOrigins: [], passageComparisons: [], passageOverlaps: [], truncated: false };

test('publication labels reject unknown bases, impossible and post-fetch dates', () => {
  assert.equal(publicationLabel({ date: '2025-01-02', basis: 'publisher-metadata' }, source.fetchedAt), '2025-01-02 · publisher metadata');
  for (const date of ['2025-02-31', '2027-01-01', 'invalid', '2025-13-01', '1900-01-01']) {
    assert.equal(publicationLabel({ date, basis: 'publisher-metadata' }, source.fetchedAt), 'Publication date unknown');
  }
  assert.equal(publicationLabel({ date: '2025-01-01', basis: 'unknown' }, source.fetchedAt), 'Publication date unknown');
  assert.equal(publicationLabel({ date: '2025-01-01', basis: 'publisher-metadata' }, 'invalid'), 'Publication date unknown');
});

test('cached comparisons reject changed, added, removed and unbound preview references', () => {
  assert.equal(comparisonVersionsMatch(report, [source]), true);
  assert.equal(comparisonVersionsMatch(report, [{ ...source, sha256: otherHash }]), false);
  assert.equal(comparisonVersionsMatch(report, []), false);
  assert.equal(comparisonVersionsMatch(report, [source, { ...source, sourceId: 'other' }]), false);
  const support = { sourceId: source.sourceId, sha256: otherHash, startLine: 2, endLine: 2, quote: 'Quote' };
  assert.equal(comparisonVersionsMatch({ ...report, passageOverlaps: [{ kind: 'repeated-sentence', supports: [support] }] }, [source]), false);
  assert.equal(comparisonVersionsMatch({ ...report, passageComparisons: [{ subject: 'A', predicate: 'B', kind: 'potential-disagreement',
    statements: [{ subject: 'A', predicate: 'B', polarity: 'affirmed', support }] }] }, [source]), false);
  assert.equal(comparisonVersionsMatch({ ...report, disagreements: [{ subject: 'latency', unit: 'ms',
    statements: [{ sourceId: source.sourceId, value: '24', support }] }] }, [source]), false);
  assert.equal(comparisonVersionsMatch({ ...report, disagreements: [{ subject: 'latency', unit: 'ms',
    statements: [{ sourceId: 'different', value: '24', support: { ...support, sha256: hash } }] }] }, [source]), false);
});

test('comparison has a labeled section and explicit action before fetching', () => {
  const cache = new QueryClient();
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache },
    createElement(ResearchComparisonPanel, { client: createApi('fixture'), projectId: 'p', sources: [source] })));
  assert.match(html, /aria-labelledby="research-comparison-title"/u);
  assert.match(html, /Compare sources/u);
  assert.doesNotMatch(html, /Preview saved source|fixture/u);
  assert.equal(cache.getQueryCache().getAll().some(query => query.state.fetchStatus === 'fetching'), false);
});
