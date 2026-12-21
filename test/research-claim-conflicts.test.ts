import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { buildResearchReport } from '../src/research-report.js';
import { researchReportResponseSchema } from '../src/research-api-contracts.js';
import { DurableResearchReports } from '../src/durable-research-reports.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { Store } from '../src/storage.js';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const claims = ['The service is available.', 'The service is not available.'];

test('individually supported opposing claims cannot be finalized together', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Research'), sources = new RemoteResearchStore(store);
    const entries = claims.map((claim, index) => {
      const source = sources.save(project.id, { url: `https://example.org/source-${index}`, title: `Source ${index}`,
        text: claim, sha256: hash(claim), fetchedAt: new Date().toISOString(), modifiedAt: null, publishedAt: null, excerpts: [claim] }, 0);
      return { claim, quote: claim, citation: { sourceId: source.sourceId, sha256: source.sha256, startLine: 1, endLine: 1 } };
    });
    const reports = new DurableResearchReports(store), draft = await reports.create(project.id, 'Availability', entries);
    assert.ok(Value.Check(researchReportResponseSchema, draft.report));
    assert.deepEqual(draft.report.claimConflicts, [{ firstIndex: 0, secondIndex: 1 }]);
    assert.deepEqual(draft.report.entries.map(entry => entry.claimEvidence), ['verbatim-statement', 'verbatim-statement']);
    assert.match(draft.report.markdown, /Claims 1 and 2 have opposing explicit statements/u);
    const reviewed = entries.map((entry, index) => ({ ...entry, review: { key: draft.report.entries[index]!.reviewKey, decision: 'accept' as const } }));
    const updated = await reports.update(project.id, draft.id, 1, 'Availability', reviewed);
    assert.equal(updated.report.ready, false);
    await assert.rejects(reports.finalize(project.id, draft.id, 2), /RESEARCH_REPORT_REVIEW_REQUIRED/u);
    assert.equal(reports.get(project.id, draft.id)?.state, 'draft');
    // A single sourced claim remains eligible after explicit review.
    const resolved = await reports.update(project.id, draft.id, 2, 'Availability', [reviewed[0]!]);
    assert.deepEqual(resolved.report.claimConflicts, []);
    assert.equal((await reports.finalize(project.id, draft.id, 3)).state, 'final');
  } finally { store.close(); }
});

test('unrelated, qualified and unavailable claims do not generate literal conflict warnings', async () => {
  const texts = ['The service is available.', 'The other service is not available.', 'The service is not always available.', 'The service is not available.'];
  const entries = texts.map((claim, index) => ({ claim, quote: claim,
    citation: { sourceId: String(index + 1), sha256: hash(claim), startLine: 1, endLine: 1 } }));
  const report = await buildResearchReport('project', entries, 'draft', async id => {
    if (id === '4') return undefined;
    const text = texts[Number(id) - 1];
    return text ? { sourceId: id, sha256: hash(text), text, title: 'Source', url: 'https://example.org/' } : undefined;
  });
  assert.deepEqual(report.claimConflicts, []);
});
