import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { completeResearchReviewContext, researchReviewContext } from '../src/research-review-context.js';
import { buildResearchReport } from '../src/research-report.js';
import { researchReportResponseSchema } from '../src/research-api-contracts.js';
import { Store } from '../src/storage.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { DurableResearchReports } from '../src/durable-research-reports.js';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

test('review context preserves original line numbers and surrounding negation', () => {
  const text = 'Background\r\n\r\nThe board has not approved the release.\r\nThe vote is next week.';
  const context = researchReviewContext(text, hash(text), 3, 3)!;
  assert.deepEqual(context.lines.map(line => [line.number, line.text]), [
    [1, 'Background'], [2, ''], [3, 'The board has not approved the release.'], [4, 'The vote is next week.']
  ]);
  assert.equal(context.omittedLines, false);
  assert.equal(researchReviewContext(text, '0'.repeat(64), 3, 3), null);
  assert.equal(researchReviewContext(text, hash(text), 0, 3), null);
  assert.equal(researchReviewContext(text, hash(text), 3, 5), null);
});

test('directional controls in source context and report prose cannot be approved', async () => {
  for (const control of ['\u061c', '\u200e', '\u200f', '\u202e', '\u2066', '\u2069', '\u206a']) {
    const text = `The board ${control}has not approved the release.`;
    const sha256 = hash(text);
    const context = researchReviewContext(text, sha256, 1, 1);
    assert.equal(context?.lines[0]?.truncated, true);
    assert.equal(context?.lines[0]?.text.includes(control), false);
    assert.equal(completeResearchReviewContext(context), false);
    const source = { sourceId: '1', sha256, title: 'Board', url: 'https://example.org/board', text };
    const entry = { claim: `Release ${control}approved`, quote: 'approved the release',
      citation: { sourceId: '1', sha256, startLine: 1, endLine: 1 } };
    await assert.rejects(buildResearchReport('project', [entry], 'draft', async () => source), /INVALID_RESEARCH_REPORT/u);
  }
});

test('review context bounds long lines, hides controls and identifies omitted lines', () => {
  const text = Array.from({ length: 30 }, (_, index) => index === 0 ? '\u202e' + 'x'.repeat(400) : 'Line ' + index).join('\n');
  const context = researchReviewContext(text, hash(text), 2, 25)!;
  assert.equal(context.lines.length, 8);
  assert.equal(context.omittedLines, true);
  assert.equal(context.lines[0]?.truncated, true);
  assert.equal(context.lines[0]?.text.length, 250);
  assert.ok(!context.lines[0]?.text.includes('\u202e'));
  assert.deepEqual(context.lines.map(line => line.number), [1, 2, 3, 4, 24, 25, 26, 27]);
});

test('report exposes only hash-verified context for supported quotations', async () => {
  const text = 'The board has not approved the release.\nThe vote is next week.';
  const source = { sourceId: '1', sha256: hash(text), title: 'Board', url: 'https://example.org/board', text };
  const entry = { claim: 'The release was approved.', quote: 'approved the release',
    citation: { sourceId: '1', sha256: hash(text), startLine: 1, endLine: 1 } };
  const report = await buildResearchReport('project', [entry], 'draft', async () => source);
  assert.ok(Value.Check(researchReportResponseSchema, report));
  assert.equal(report.entries[0]?.claimEvidence, 'review-required');
  assert.match(report.entries[0]?.sourceContext?.lines[0]?.text ?? '', /not approved/u);
  const stale = await buildResearchReport('project', [entry], 'draft', async () => ({ ...source, text: 'Changed' }));
  assert.equal(stale.entries[0]?.sourceContext, null);
  assert.equal(stale.entries[0]?.status, 'source-unavailable');
});

test('a review from before context display cannot authorize finalization', async () => {
  const text = 'The board has not approved the release.';
  const source = { sourceId: '1', sha256: hash(text), title: 'Board', url: 'https://example.org/board', text };
  const entry = { claim: 'The release was approved.', quote: 'approved the release',
    citation: { sourceId: '1', sha256: hash(text), startLine: 1, endLine: 1 } };
  const oldKey = hash(JSON.stringify(['echa-report-review-v1', 'project', entry.claim, entry.quote,
    '1', entry.citation.sha256, 1, 1]));
  await assert.rejects(buildResearchReport('project', [{ ...entry, review: { key: oldKey, decision: 'accept' } }],
    'final', async () => source), /RESEARCH_REPORT_REVIEW_REQUIRED/u);
});

test('omitted, shortened or sanitized context cannot authorize report finalization', async () => {
  for (const text of [
    Array.from({ length: 12 }, (_, index) => `Source line ${index + 1} states a claim.`).join('\n'),
    'The board has not approved the release. ' + 'x'.repeat(300),
    'The board has not \u202eapproved the release.'
  ]) {
    const source = { sourceId: '1', sha256: hash(text), title: 'Board', url: 'https://example.org/board', text };
    const entry = { claim: 'The release was approved.', quote: text.includes('\n') ? 'Source line 1 states a claim.' : 'The board has not',
      citation: { sourceId: '1', sha256: hash(text), startLine: 1, endLine: text.includes('\n') ? 12 : 1 } };
    const draft = await buildResearchReport('project', [entry], 'draft', async () => source);
    assert.equal(draft.entries[0]?.status, 'supported-quote');
    assert.equal(completeResearchReviewContext(draft.entries[0]?.sourceContext), false);
    const reviewed = { ...entry, review: { key: draft.entries[0]!.reviewKey, decision: 'accept' as const } };
    const acceptedDraft = await buildResearchReport('project', [reviewed], 'draft', async () => source);
    assert.equal(acceptedDraft.ready, false);
    await assert.rejects(buildResearchReport('project', [reviewed], 'final', async () => source), /RESEARCH_REPORT_REVIEW_REQUIRED/u);
  }
});

test('durable finalization recomputes context even when a saved draft claims to be ready', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Research');
    const sources = new RemoteResearchStore(store);
    const text = 'The board has not approved the release. ' + 'x'.repeat(300);
    const source = sources.save(project.id, { url: 'https://example.org/board', title: 'Board', text,
      sha256: hash(text), fetchedAt: new Date().toISOString(), modifiedAt: null, publishedAt: null, excerpts: [text] }, 0);
    const entry = { claim: 'The release was approved.', quote: 'approved the release',
      citation: { sourceId: source.sourceId, sha256: source.sha256, startLine: 1, endLine: 1 } };
    const reports = new DurableResearchReports(store);
    const draft = await reports.create(project.id, 'Board report', [entry]);
    const updated = await reports.update(project.id, draft.id, 1, 'Board report', [{ ...entry,
      review: { key: draft.report.entries[0]!.reviewKey, decision: 'accept' } }]);
    assert.equal(updated.report.ready, false);
    // Model an older or damaged cached report. Finalization must use current source bytes.
    store.db.prepare('UPDATE research_reports SET report_json=? WHERE id=?')
      .run(JSON.stringify({ ...updated.report, ready: true }), draft.id);
    await assert.rejects(reports.finalize(project.id, draft.id, 2), /RESEARCH_REPORT_REVIEW_REQUIRED/u);
    assert.equal(reports.get(project.id, draft.id)?.state, 'draft');
  } finally { store.close(); }
});
