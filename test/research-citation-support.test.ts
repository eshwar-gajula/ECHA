import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { auditResearchCitationQuotes } from '../src/research-citation-support.js';

const source = 'Intro\nThe station opened in 2024.\nThe service runs every day.\n';
const sha256 = createHash('sha256').update(source).digest('hex');
const citation = { sourceId: 'source_1', sha256, startLine: 2, endLine: 3 };

test('citation quote audit binds an exact passage to the source version and line range', async () => {
  const claims = [
    { claim: 'The station opened in 2024.', quote: 'The station opened in 2024.', citation },
    { claim: 'The station closed in 2024.', quote: 'The station closed in 2024.', citation },
    { claim: 'The service runs.', quote: 'The service runs every day.', citation: { ...citation, startLine: 2, endLine: 2 } },
    { claim: 'Missing source', quote: 'The service runs every day.', citation: { ...citation, sourceId: 'foreign' } },
    { claim: 'Stale source', quote: 'The service runs every day.', citation: { ...citation, sha256: '0'.repeat(64) } }
  ];
  const result = await auditResearchCitationQuotes(claims, async id => id === 'source_1' ? source : undefined);
  assert.deepEqual(result.map(item => item.status), [
    'supported-quote', 'unsupported-quote', 'unsupported-quote', 'source-unavailable', 'source-unavailable'
  ]);
  assert.equal(result[0]?.citation.sha256, sha256);
  assert.deepEqual(result.map(item => item.claimEvidence), [
    'verbatim-statement', 'unverified', 'unverified', 'unverified', 'unverified'
  ]);
});

test('claim evidence distinguishes verbatim statements from contradictions and partial quotations', async () => {
  const claims = [
    { claim: 'The station opened in 2024', quote: 'The station opened in 2024.', citation },
    { claim: 'The station did not open in 2024.', quote: 'The station opened in 2024.', citation },
    { claim: 'The station opened in 2024.', quote: 'station opened in 2024', citation },
    { claim: 'The station opened in 2024?', quote: 'The station opened in 2024.', citation },
    { claim: 'The service runs every day.', quote: 'The service runs every day.', citation }
  ];
  const results = await auditResearchCitationQuotes(claims, async () => source);
  assert.ok(results.every(result => result.status === 'supported-quote'));
  assert.deepEqual(results.map(result => result.claimEvidence), [
    'verbatim-statement', 'review-required', 'review-required', 'review-required', 'verbatim-statement'
  ]);
});

test('citation quote audit rejects malformed or excessive evidence and honors cancellation', async () => {
  await assert.rejects(auditResearchCitationQuotes([{ claim: 'x', quote: 'long enough quote', citation: { ...citation, startLine: 0 } }],
    async () => source), /INVALID_RESEARCH_CITATION_AUDIT/u);
  await assert.rejects(auditResearchCitationQuotes([{ claim: 'x', quote: '        ', citation }], async () => source),
    /INVALID_RESEARCH_CITATION_AUDIT/u);
  await assert.rejects(auditResearchCitationQuotes(Array.from({ length: 21 }, () => ({ claim: 'x', quote: 'long enough quote', citation })),
    async () => source), /INVALID_RESEARCH_CITATION_AUDIT/u);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(auditResearchCitationQuotes([{ claim: 'x', quote: 'long enough quote', citation }], async () => source, controller.signal));
});

test('citation matching preserves meaningful Unicode notation while accepting canonical equivalents', async () => {
  const text = 'The limit is 10⁶ bytes.\nThe café opened today.';
  const version = createHash('sha256').update(text).digest('hex');
  const reference = { sourceId: 'unicode', sha256: version, startLine: 1, endLine: 1 };
  const result = await auditResearchCitationQuotes([
    { claim: 'The limit is 106 bytes.', quote: 'The limit is 106 bytes.', citation: reference },
    { claim: 'The limit is 10⁶ bytes.', quote: 'The limit is 10⁶ bytes.', citation: reference },
    { claim: 'The cafe\u0301 opened today.', quote: 'The cafe\u0301 opened today.', citation: { ...reference, startLine: 2, endLine: 2 } }
  ], async () => text);
  assert.deepEqual(result.map(item => [item.status, item.claimEvidence]), [
    ['unsupported-quote', 'unverified'], ['supported-quote', 'verbatim-statement'], ['supported-quote', 'verbatim-statement']
  ]);
});

test('citation audit rejects non-string identifiers before reading a source', async () => {
  let reads = 0;
  for (const malformed of [{ ...citation, sourceId: 123 }, { ...citation, sha256: [sha256] }]) {
    await assert.rejects(auditResearchCitationQuotes([
      { claim: 'The station opened in 2024.', quote: 'The station opened in 2024.', citation: malformed as unknown as typeof citation }
    ], async () => { reads++; return source; }), /INVALID_RESEARCH_CITATION_AUDIT/u);
  }
  assert.equal(reads, 0);
});

test('quoted evidence respects token boundaries and paragraph breaks', async () => {
  const text = 'The request was disapproved.\n\nThe next request was approved.\nThe board met\non Tuesday.';
  const ref = { sourceId: 'source', sha256: createHash('sha256').update(text).digest('hex'), startLine: 1, endLine: 5 };
  const result = await auditResearchCitationQuotes([
    { claim: 'The request was approved.', quote: 'approved.', citation: { ...ref, endLine: 1 } },
    { claim: 'The request was approved.', quote: 'was approved.', citation: { ...ref, endLine: 1 } },
    { claim: 'The next request was approved.', quote: 'The next request was approved.', citation: ref },
    { claim: 'The board met on Tuesday.', quote: 'The board met on Tuesday.', citation: ref },
    { claim: 'The request was disapproved. The next request was approved.',
      quote: 'disapproved. The next request was approved.', citation: ref }
  ], async () => text);
  assert.deepEqual(result.map(item => item.status), [
    'unsupported-quote', 'unsupported-quote', 'supported-quote', 'supported-quote', 'unsupported-quote'
  ]);
  assert.equal(result[3]?.claimEvidence, 'review-required');
});

test('audit distinguishes partial quotations from complete lines and ambiguous occurrences', async () => {
  const text = 'The product is not approved for release.\nThe review is pending.\nThe review is pending.';
  const ref = { sourceId: 'source', sha256: createHash('sha256').update(text).digest('hex'), startLine: 1, endLine: 3 };
  const result = await auditResearchCitationQuotes([
    { claim: 'The product is approved.', quote: 'approved for release', citation: ref },
    { claim: 'The review is pending.', quote: 'The review is pending.', citation: ref },
    { claim: 'The product is not approved for release.', quote: 'The product is not approved for release.', citation: ref }
  ], async () => text);
  assert.deepEqual(result.map(item => item.quoteContext.kind), ['partial-lines', 'ambiguous', 'complete-lines']);
  assert.deepEqual(result[1]?.quoteContext.matches.map(match => match.startLine), [2, 3]);
  assert.equal(result[0]?.claimEvidence, 'review-required');
});

test('repeated quotes cannot establish verbatim evidence or contradiction from the first occurrence', async () => {
  const text = 'The release is not approved.\nThe release is approved.\nThe release is approved.';
  const citation = { sourceId: 'source', sha256: createHash('sha256').update(text).digest('hex'), startLine: 1, endLine: 3 };
  const [ambiguous, unique, denial] = await auditResearchCitationQuotes([
    { claim: 'The release is approved.', quote: 'The release is approved.', citation },
    { claim: 'The release is approved.', quote: 'The release is approved.', citation: { ...citation, startLine: 2, endLine: 2 } },
    { claim: 'The release is approved.', quote: 'The release is not approved.', citation: { ...citation, endLine: 1 } }
  ], async () => text);
  assert.equal(ambiguous?.quoteContext.kind, 'ambiguous');
  assert.equal(ambiguous?.claimEvidence, 'review-required');
  assert.equal(unique?.claimEvidence, 'verbatim-statement');
  assert.equal(denial?.claimEvidence, 'contradicted-statement');
});
