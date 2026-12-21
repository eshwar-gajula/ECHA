import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { marked } from 'marked';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { buildResearchReport, researchReportReviewKey } from '../src/research-report.js';
import { researchReportResponseSchema } from '../src/research-api-contracts.js';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

test('repeated quotations require a unique cited occurrence even after explicit review', async () => {
  const text = 'The station opened in 2024.\nThe station opened in 2024.';
  const source = { sourceId: '1', sha256: hash(text), title: 'Station', url: 'https://news.example.org/station', text };
  const entry = { claim: 'The station opened in 2024.', quote: 'The station opened in 2024.',
    citation: { sourceId: '1', sha256: source.sha256, startLine: 1, endLine: 2 } };
  const read = async () => source;
  const draft = await buildResearchReport('project', [entry], 'draft', read);
  assert.equal(draft.entries[0]?.quoteContext?.kind, 'ambiguous');
  const reviewed = { ...entry, review: { key: draft.entries[0]!.reviewKey, decision: 'accept' as const } };
  assert.equal((await buildResearchReport('project', [reviewed], 'draft', read)).ready, false);
  await assert.rejects(buildResearchReport('project', [reviewed], 'final', read), /REVIEW_REQUIRED/u);
  const narrowed = { ...entry, citation: { ...entry.citation, endLine: 1 } };
  const checked = await buildResearchReport('project', [narrowed], 'draft', read);
  const final = await buildResearchReport('project', [{ ...narrowed, review: { key: checked.entries[0]!.reviewKey, decision: 'accept' } }], 'final', read);
  assert.equal(final.ready, true);
});

test('report blocks explicit source contradictions even after review', async () => {
  const text = 'The product is not approved for release.';
  const source = { sourceId: '1', sha256: hash(text), title: 'Review', url: 'https://news.example.org/review', text };
  const entry = { claim: 'The product is approved for release.', quote: 'approved for release',
    citation: { sourceId: '1', sha256: source.sha256, startLine: 1, endLine: 1 } };
  const draft = await buildResearchReport('project', [entry], 'draft', async () => source);
  assert.equal(draft.entries[0]?.quoteContext?.kind, 'partial-lines');
  assert.equal(draft.entries[0]?.claimEvidence, 'contradicted-statement');
  assert.match(draft.markdown, /surrounding wording may change its meaning/u);
  await assert.rejects(buildResearchReport('project', [{ ...entry, review: { key: draft.entries[0]!.reviewKey, decision: 'accept' } }], 'final', async () => source), /REVIEW_REQUIRED/u);
});

test('report preserves partial quote warnings through review and export', async () => {
  const text = 'The product is approved for release.';
  const source = { sourceId: '1', sha256: hash(text), title: 'Review', url: 'https://news.example.org/review', text };
  const entry = { claim: 'The product has release approval.', quote: 'approved for release',
    citation: { sourceId: '1', sha256: source.sha256, startLine: 1, endLine: 1 } };
  const draft = await buildResearchReport('project', [entry], 'draft', async () => source);
  const final = await buildResearchReport('project', [{ ...entry, review: { key: draft.entries[0]!.reviewKey, decision: 'accept' } }], 'final', async () => source);
  assert.match(final.markdown, /partial source line/u);
});

test('report provenance distinguishes publisher, retrieval and modification dates and binds review to metadata', async () => {
  const text = 'The station opened in 2024.';
  const source = { sourceId: '1', sha256: hash(text), title: 'Station', url: 'https://news.example.org/station', text,
    fetchedAt: '2025-03-01T10:00:00.000Z', modifiedAt: '2025-02-01T10:00:00.000Z',
    publishedAt: '2024-01-01T00:00:00.000Z', publicationBasis: 'article-jsonld' as const };
  const entry = { claim: text, quote: text, citation: { sourceId: '1', sha256: source.sha256, startLine: 1, endLine: 1 } };
  const draft = await buildResearchReport('project', [entry], 'draft', async () => source);
  const reviewed = { ...entry, review: { key: draft.entries[0]!.reviewKey, decision: 'accept' as const } };
  const final = await buildResearchReport('project', [reviewed], 'final', async () => source);
  assert.equal(final.sources[0]?.publicationBasis, 'article-jsonld');
  assert.match(final.markdown, /Published 2024-01-01T00:00:00.000Z \(article-jsonld\)/u);
  assert.match(final.markdown, /Retrieved 2025-03-01T10:00:00.000Z · Modified 2025-02-01T10:00:00.000Z/u);
  const changed = { ...source, publishedAt: '2024-01-02T00:00:00.000Z' };
  await assert.rejects(buildResearchReport('project', [reviewed], 'final', async () => changed), /REVIEW_REQUIRED/u);
  let reads = 0;
  await assert.rejects(buildResearchReport('project', [reviewed], 'final', async () => ++reads === 1 ? source : changed), /REVIEW_REQUIRED/u);
  await assert.rejects(buildResearchReport('project', [entry], 'draft', async () => ({ ...source, publishedAt: '2026-01-01T00:00:00.000Z' })), /INVALID_RESEARCH_REPORT/u);
  const unknown = await buildResearchReport('project', [entry], 'draft', async () => ({ ...source, publishedAt: null, publicationBasis: 'unknown' }));
  assert.match(unknown.markdown, /Published unknown · Retrieved/u);
});

test('export links each claim to its source and distinguishes verbatim statements from reviewed interpretations', async () => {
  const text = 'The station opened in 2024.\nThe service runs every day.';
  const source = { sourceId: '1', sha256: hash(text), title: 'Station [notes] & updates',
    url: 'https://news.example.org/station(2024)&notes', text };
  const entries = [
    { claim: 'The station opened in 2024.', quote: 'The station opened in 2024.', citation: { sourceId: '1', sha256: source.sha256, startLine: 1, endLine: 1 } },
    { claim: 'The service is available daily.', quote: 'The service runs every day.', citation: { sourceId: '1', sha256: source.sha256, startLine: 2, endLine: 2 } }
  ];
  const draft = await buildResearchReport('project', entries, 'draft', async () => source);
  assert.deepEqual(draft.entries.map(entry => entry.claimEvidence), ['verbatim-statement', 'review-required']);
  const reviewed = entries.map((entry, index) => ({ ...entry, review: { key: draft.entries[index]!.reviewKey, decision: 'accept' as const } }));
  const result = await buildResearchReport('project', reviewed, 'final', async () => source);
  const html = await marked.parse(result.markdown);
  assert.match(html, /href="https:\/\/news\.example\.org\/station\(2024\)&amp;notes">Source 1, lines 1–1<\/a>/u);
  assert.match(html, /href="https:\/\/news\.example\.org\/station\(2024\)&amp;notes">Source 1, lines 2–2<\/a>/u);
  assert.match(html, /Claim matches a complete source line/u);
  assert.match(html, /Claim requires interpretation or paraphrase review/u);
  assert.match(html, /<blockquote>/u);
  assert.match(html, /Station \[notes\] &amp; updates<\/a>/u);
  assert.match(html, /Review accepted/u);
});

test('report reviews bind exact project, quote, claim and source range and recheck source bytes', async () => {
  const text = 'The station opened in 2024.';
  const source = { sourceId: '1', sha256: hash(text), title: 'Station', url: 'https://news.example.org/station', text };
  const entry = { claim: text, quote: text, citation: { sourceId: '1', sha256: hash(text), startLine: 1, endLine: 1 } };
  const read = async () => source;
  const draft = await buildResearchReport('project', [entry, entry], 'draft', read);
  assert.equal(draft.ready, false); assert.equal(draft.sources.length, 1);
  assert.equal(draft.entries[0]?.review, 'pending');
  const reviewed = { ...entry, review: { key: draft.entries[0]!.reviewKey, decision: 'accept' as const } };
  assert.equal(researchReportReviewKey('other', entry) === reviewed.review.key, false);
  const final = await buildResearchReport('project', [reviewed], 'final', read);
  assert.equal(final.ready, true); assert.match(final.markdown, /Factual accuracy remains subject to review/u);
  await assert.rejects(buildResearchReport('project', [{ ...reviewed, claim: 'A changed claim.' }], 'final', read), /REVIEW_REQUIRED/u);
  await assert.rejects(buildResearchReport('project', [{ ...reviewed, quote: 'A changed quotation.' }], 'final', read), /REVIEW_REQUIRED/u);
  await assert.rejects(buildResearchReport('project', [reviewed], 'final', async () => ({ ...source, text: 'Changed source' })), /REVIEW_REQUIRED/u);
  let reads = 0;
  await assert.rejects(buildResearchReport('project', [reviewed], 'final', async () => ++reads === 1 ? source : undefined), /REVIEW_REQUIRED/u);
  await assert.rejects(buildResearchReport('project', [{ ...reviewed, review: { ...reviewed.review, decision: 'reject' } }], 'final', read), /REVIEW_REQUIRED/u);
});

test('authenticated project report combines verified snapshots and rejects foreign or deleted sources', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Report'), other = store.createProject('Other');
  const sources = new RemoteResearchStore(store);
  const save = (url: string, text: string) => sources.save(project.id, { url, title: 'Source', text, sha256: hash(text),
    fetchedAt: new Date().toISOString(), modifiedAt: null, publishedAt: null, excerpts: [text] }, 0);
  const a = save('https://news.example.org/one', 'The station opened in 2024.');
  const b = save('https://city.example.net/two', 'The service runs every day.');
  const entries = [a, b].map((source, index) => {
    const quote = index ? 'The service runs every day.' : 'The station opened in 2024.';
    return { claim: quote, quote, citation: { sourceId: source.sourceId, sha256: source.sha256, startLine: 1, endLine: 1 } };
  });
  const token = randomBytes(32).toString('hex');
  const api = createApi(store, token);
  const request = (projectId: string, body: unknown, authenticated = true) => api.request(`/v1/projects/${projectId}/research/report`, {
    method: 'POST', headers: { ...(authenticated ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  try {
    assert.equal((await request(project.id, { mode: 'draft', entries }, false)).status, 401);
    assert.equal((await request(project.id, { mode: 'draft', entries, unexpected: true })).status, 400);
    assert.equal((await request('missing', { mode: 'draft', entries })).status, 404);
    const response = await request(project.id, { mode: 'draft', entries });
    assert.equal(response.status, 200); assert.match(response.headers.get('cache-control') ?? '', /no-store/u);
    const draft = await response.json() as Awaited<ReturnType<typeof buildResearchReport>>;
    assert.ok(Value.Check(researchReportResponseSchema, draft)); assert.equal(draft.sources.length, 2);
    const reviewed = entries.map((entry, index) => ({ ...entry, review: { key: draft.entries[index]!.reviewKey, decision: 'accept' } }));
    assert.equal((await request(project.id, { mode: 'final', entries: reviewed })).status, 200);
    const foreign = await request(other.id, { mode: 'draft', entries });
    const foreignReport = await foreign.json() as typeof draft;
    assert.ok(foreignReport.entries.every(entry => entry.status === 'source-unavailable'));
    assert.equal((await request(other.id, { mode: 'final', entries: reviewed })).status, 409);
    sources.delete(project.id, b.sourceId);
    assert.equal((await request(project.id, { mode: 'final', entries: reviewed })).status, 409);
  } finally { api.dispose(); store.close(); }
});
