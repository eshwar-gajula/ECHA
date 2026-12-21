import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApi, type RemoteResearchSource, type ResearchComparison } from '../src/api';
import { comparisonVersionsMatch, newestResearchSelection, researchComparisonKey, researchSelectionCurrent, ResearchComparisonPanel } from '../src/ui/research-comparison';

const sources: RemoteResearchSource[] = Array.from({ length: 25 }, (_, index) => ({
  sourceId: String(4_500_000_000_000_000 + index), sha256: (index + 1).toString(16).padStart(64, '0'),
  title: `Source ${index}`, url: `https://example.org/${index}`, bytes: 20,
  fetchedAt: new Date(Date.UTC(2026, 0, index + 1)).toISOString(), modifiedAt: null, publishedAt: null
}));
function report(selection: readonly Pick<RemoteResearchSource, 'sourceId' | 'sha256'>[]): ResearchComparison {
  return { sources: selection.map(s => ({ ...s, origin: 'https://example.org', publication: { date: null, basis: 'unknown' },
    fetchedAt: sources[0]!.fetchedAt, modifiedAt: null, observations: [] })), disagreements: [], sharedOrigins: [], passageComparisons: [], truncated: false };
}

test('default selection is newest 20 and explicitly selected older versions remain available', () => {
  const chosen = newestResearchSelection(sources);
  assert.equal(chosen.length, 20); assert.equal(chosen[0]?.sourceId, sources[24]?.sourceId);
  assert.ok(!chosen.some(s => s.sourceId === sources[0]?.sourceId));
  const older = [sources[0]!, sources[1]!];
  assert.equal(researchSelectionCurrent(older, sources), true);
  assert.equal(comparisonVersionsMatch(report(older), sources, older), true);
  assert.equal(comparisonVersionsMatch(report(older), sources, chosen), false);
  assert.equal(researchSelectionCurrent(older, sources.slice(1)), false);
  assert.equal(researchSelectionCurrent([older[0]!, older[0]!], sources), false);
  assert.equal(researchSelectionCurrent(sources, sources), false);
});

test('cache keys bind project and exact versions, with order-independent selection', () => {
  const pair = sources.slice(0, 2), changed = [{ ...pair[0]!, sha256: 'f'.repeat(64) }, pair[1]!];
  assert.deepEqual(researchComparisonKey('p', pair), researchComparisonKey('p', [...pair].reverse()));
  assert.notDeepEqual(researchComparisonKey('p', pair), researchComparisonKey('p', changed));
  assert.notDeepEqual(researchComparisonKey('p', pair), researchComparisonKey('other', pair));
  assert.notDeepEqual(researchComparisonKey('p', pair, 'orchard latency'), researchComparisonKey('p', pair, 'capacity'));
  assert.equal(comparisonVersionsMatch(report(pair), [changed[0]!, ...sources.slice(1)], pair), false);
  const support = { sourceId: sources[3]!.sourceId, sha256: sources[3]!.sha256, startLine: 1, endLine: 1, quote: 'outside selection' };
  assert.equal(comparisonVersionsMatch({ ...report(pair), passageOverlaps: [{ kind: 'repeated-sentence', supports: [support] }] }, sources, pair), false);
  assert.equal(comparisonVersionsMatch({ ...report(pair), focusCoverage: [{ ...support, lineCount: 5, matchedTerms: 1 }] }, sources, pair), false);
});

test('compare request sends repeated IDs and rejects invalid, duplicate and oversized selections', async () => {
  const original = globalThis.fetch; let path = '';
  globalThis.fetch = async input => { path = String(input); return Response.json(report(sources.slice(0, 2))); };
  try {
    const client = createApi('fixture');
    await client.compareResearch('p/1', undefined, sources.slice(0, 2).map(s => s.sourceId), 'orchard latency');
    const url = new URL(path, 'http://localhost');
    assert.equal(url.pathname, '/v1/projects/p%2F1/research/compare');
    assert.deepEqual(url.searchParams.getAll('sourceId'), sources.slice(0, 2).map(s => s.sourceId));
    assert.equal(url.searchParams.get('focus'), 'orchard latency');
    for (const ids of [[], ['invalid'], [sources[0]!.sourceId, sources[0]!.sourceId], sources.map(s => s.sourceId)])
      assert.throws(() => client.compareResearch('p', undefined, ids));
  } finally { globalThis.fetch = original; }
});

test('selection is accessible and explains default and limit before comparison', () => {
  const cache = new QueryClient();
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache }, createElement(ResearchComparisonPanel, {
    client: createApi('fixture'), projectId: 'p', sources
  })));
  assert.match(html, /Sources to compare/u); assert.match(html, /20 selected/u);
  assert.match(html, /Source 0/u); assert.match(html, /Refresh saved sources/u);
  assert.match(html, /Focus comparison \(optional\)/u);
  assert.equal((html.match(/type="checkbox"/gu) ?? []).length, 25);
  assert.equal((html.match(/checked=""/gu) ?? []).length, 20);
});
