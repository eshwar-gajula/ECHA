import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApi } from '../src/api';
import { publicationLabel, researchComparisonKey, ResearchComparisonPanel } from '../src/ui/research-comparison';
import { citationAuditLabel, isCurrentCitationAudit, ResearchCitationAuditForm } from '../src/ui/research-citation-audit';

test('publication provenance never substitutes modification or fetch dates', () => {
  assert.equal(publicationLabel({ date: null, basis: 'unknown' }), 'Publication date unknown');
  assert.equal(publicationLabel({ date: 'invalid', basis: 'publisher-metadata' }), 'Publication date unknown');
  assert.equal(publicationLabel({ date: '2026-01-02', basis: 'search-index' }), '2026-01-02 · search index');
  assert.equal(publicationLabel({ date: '2026-01-02', basis: 'publisher-metadata' }), '2026-01-02 · publisher metadata');
});

test('comparison requires an explicit request and is scoped to the project', () => {
  const cache = new QueryClient();
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache }, createElement(ResearchComparisonPanel, {
    client: createApi('fixture'), projectId: 'a', sources: []
  })));
  assert.match(html, /Compare sources/u);
  assert.match(html, /do not establish credibility or truth/u);
  assert.notDeepEqual(researchComparisonKey('a'), researchComparisonKey('b'));
  assert.equal(cache.getQueryCache().getAll().some(query => query.state.fetchStatus === 'fetching'), false);
});

test('source preview carries exact hash and line bounds with authentication', async () => {
  const original = globalThis.fetch;
  let path = '', options: RequestInit | undefined;
  globalThis.fetch = async (input, init) => { path = String(input); options = init; return Response.json({ source: {} }); };
  try {
    const signal = new AbortController().signal;
    await createApi('fixture').openKnowledgeSource('a/b', '4500000000000000', 'a'.repeat(64), 4, 6, signal);
    const url = new URL(path, 'http://localhost');
    assert.equal(url.pathname, '/v1/projects/a%2Fb/knowledge/sources/4500000000000000');
    assert.equal(url.searchParams.get('sha256'), 'a'.repeat(64));
    assert.equal(url.searchParams.get('startLine'), '4'); assert.equal(url.searchParams.get('endLine'), '6');
    assert.equal(options?.signal, signal); assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer fixture');
  } finally { globalThis.fetch = original; }
});

test('citation audit exposes editable evidence and posts only the scoped reference', async () => {
  const citation = { sourceId: '4500000000000001', sha256: 'a'.repeat(64), startLine: 2, endLine: 3 };
  const client = createApi('fixture');
  const html = renderToStaticMarkup(createElement(ResearchCitationAuditForm, { client, projectId: 'p', citation,
    initialQuote: 'A cited source passage.', onClose() {} }));
  assert.match(html, /Claim/); assert.match(html, /Quoted passage/); assert.match(html, /Check quote/);
  const original = globalThis.fetch;
  let path = '', body: unknown;
  globalThis.fetch = async (input, init) => { path = String(input); body = JSON.parse(String(init?.body)); return Response.json({ results: [] }); };
  try {
    const claims = [{ claim: 'Claim', quote: 'A cited source passage.', citation }];
    await client.auditResearchCitations('p/1', claims);
    assert.equal(path, '/v1/projects/p%2F1/research/citation-audit'); assert.deepEqual(body, { claims });
  } finally { globalThis.fetch = original; }
});

test('citation audit labels distinguish literal matches from factual verification', () => {
  assert.match(citationAuditLabel({ status: 'supported-quote', claimEvidence: 'verbatim-statement' }), /complete cited source line.*Factual accuracy still needs review/u);
  assert.match(citationAuditLabel({ status: 'supported-quote', claimEvidence: 'review-required' }), /Review whether it supports the claim/u);
  assert.match(citationAuditLabel({ status: 'supported-quote', claimEvidence: 'contradicted-statement' }), /opposing explicit statements.*Revise/u);
  assert.match(citationAuditLabel({ status: 'unsupported-quote', claimEvidence: 'unverified' }), /quote was not found.*unverified/u);
  assert.match(citationAuditLabel({ status: 'source-unavailable', claimEvidence: 'unverified' }), /source version is unavailable/u);
});

test('citation audit results must match the submitted claim and exact source location', () => {
  const citation = { sourceId: '4500000000000001', sha256: 'a'.repeat(64), startLine: 2, endLine: 3 };
  const result = { claim: 'Original claim', citation, status: 'supported-quote' as const, claimEvidence: 'review-required' as const };
  assert.equal(isCurrentCitationAudit(result, ' Original claim ', citation), true);
  assert.equal(isCurrentCitationAudit(result, 'Edited claim', citation), false);
  assert.equal(isCurrentCitationAudit(result, result.claim, { ...citation, sha256: 'b'.repeat(64) }), false);
  assert.equal(isCurrentCitationAudit(result, result.claim, { ...citation, startLine: 1 }), false);
  assert.equal(isCurrentCitationAudit(undefined, result.claim, citation), false);
});
