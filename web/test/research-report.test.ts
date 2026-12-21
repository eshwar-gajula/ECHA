import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RemoteResearchSource, ResearchReport, ResearchReportEntry } from '../src/api';
import { completeReportSourceContext, uniqueReportQuote, ResearchReportPanel, reportMatchesEntries, reportSourcesCurrent, researchReportDraftKey, researchCreateAttempt } from '../src/ui/research-report';
import { createApi } from '../src/api';

const citation = { sourceId: '1', sha256: 'a'.repeat(64), startLine: 2, endLine: 3 };
const entry: ResearchReportEntry = { claim: 'A claim.', quote: 'A quoted passage.', citation };
const source = { sourceId: '1', sha256: citation.sha256, title: 'Source', url: 'https://example.org/',
  bytes: 20, fetchedAt: '2026-12-19T00:00:00.000Z', modifiedAt: null, publishedAt: null } satisfies RemoteResearchSource;
const report: ResearchReport = { mode: 'draft', ready: false, entries: [{ ...entry,
  status: 'supported-quote', claimEvidence: 'review-required', reviewKey: 'b'.repeat(64), review: 'pending' }],
  sources: [source], markdown: '# Research report' };

test('report approval requires a unique quote in the selected range', () => {
  const context = { kind: 'complete-lines' as const, matches: [{ startLine: 2, endLine: 2, completeLines: true }], additionalMatches: false };
  assert.equal(uniqueReportQuote(undefined), false);
  assert.equal(uniqueReportQuote(context), true);
  assert.equal(uniqueReportQuote({ ...context, kind: 'partial-lines' }), true);
  assert.equal(uniqueReportQuote({ ...context, kind: 'ambiguous' }), false);
  assert.equal(uniqueReportQuote({ ...context, additionalMatches: true }), false);
});

test('review requires complete visible source context', () => {
  const line = { number: 1, text: 'A quoted passage.', truncated: false };
  assert.equal(completeReportSourceContext(undefined), false);
  assert.equal(completeReportSourceContext({ lines: [], omittedLines: false }), false);
  assert.equal(completeReportSourceContext({ lines: [line], omittedLines: true }), false);
  assert.equal(completeReportSourceContext({ lines: [{ ...line, truncated: true }], omittedLines: false }), false);
  assert.equal(completeReportSourceContext({ lines: [line], omittedLines: false }), true);
});

test('report responses must match every claim, quote and source range', () => {
  assert.equal(reportMatchesEntries(report, [entry]), true);
  for (const changed of [{ ...entry, claim: 'Changed' }, { ...entry, quote: 'Changed quote' },
    { ...entry, citation: { ...citation, endLine: 4 } }, { ...entry, citation: { ...citation, sha256: 'c'.repeat(64) } }]) {
    assert.equal(reportMatchesEntries(report, [changed]), false);
  }
  assert.equal(reportMatchesEntries({ ...report, entries: [{ ...report.entries[0]!, reviewKey: 'invalid' }] }, [entry]), false);
});

test('reports refuse missing or replaced source snapshots', () => {
  assert.equal(reportSourcesCurrent([entry], [source]), true);
  assert.equal(reportSourcesCurrent([entry], []), false);
  assert.equal(reportSourcesCurrent([entry], [{ ...source, sha256: 'c'.repeat(64) }]), false);
});

test('report UI requires a checked draft and explains review limits', () => {
  const html = renderToStaticMarkup(createElement(ResearchReportPanel, { client: null, projectId: 'project',
    sources: [source], entries: [entry], onChange: () => {} }));
  assert.match(html, /Cited research report/u);
  assert.match(html, /does not establish factual accuracy/u);
  assert.match(html, /disabled=""[^>]*>Download reviewed report/u);
  assert.match(html, /Remove claim 1/u);
  assert.match(html, /Save report draft/u);
  assert.match(html, /Refresh saved reports/u);
  assert.match(html, /disabled=""[^>]*>Finalize saved report/u);
});

test('saved report identity includes title, claim and review decisions', () => {
  const key = researchReportDraftKey('Title', [entry]);
  assert.notEqual(key, researchReportDraftKey('Other', [entry]));
  assert.notEqual(key, researchReportDraftKey('Title', [{ ...entry, review: { key: 'b'.repeat(64), decision: 'accept' } }]));
});

test('uncertain create retries reuse the same key only for the same submitted content', () => {
  let sequence = 0;
  const makeKey = () => String(++sequence);
  const first = researchCreateAttempt(null, 'first', makeKey);
  assert.deepEqual(researchCreateAttempt(first, 'first', makeKey), first);
  assert.deepEqual(researchCreateAttempt(first, 'changed', makeKey), { body: 'changed', key: '2' });
});

test('durable report API uses authenticated project routes and revision fences', async () => {
  const original = globalThis.fetch;
  const requests: Array<{ path: string; method: string; body: unknown; key: string | null }> = [];
  globalThis.fetch = async (input, init) => {
    const request = new Request(new URL(String(input), 'http://localhost'), init);
    assert.equal(request.headers.get('authorization'), 'Bearer test-token');
    requests.push({ path: new URL(request.url).pathname, method: request.method, key: request.headers.get('idempotency-key'),
      body: request.method === 'GET' ? null : await request.json() });
    return Response.json({});
  };
  try {
    const client = createApi('test-token');
    await client.researchReports('p'); await client.createResearchReport('p', 'Title', [entry], 'request-key-123456');
    await client.updateResearchReport('p', 'r', 2, 'Title', [entry]); await client.finalizeResearchReport('p', 'r', 3);
    assert.deepEqual(requests.map(({ path, method }) => [path, method]), [
      ['/v1/projects/p/research/reports', 'GET'], ['/v1/projects/p/research/reports', 'POST'],
      ['/v1/projects/p/research/reports/r', 'PUT'], ['/v1/projects/p/research/reports/r/finalize', 'POST']
    ]);
    assert.deepEqual(requests[2]?.body, { expectedRevision: 2, title: 'Title', entries: [entry] });
    assert.equal(requests[1]?.key, 'request-key-123456');
    assert.deepEqual(requests[3]?.body, { expectedRevision: 3 });
  } finally { globalThis.fetch = original; }
});
