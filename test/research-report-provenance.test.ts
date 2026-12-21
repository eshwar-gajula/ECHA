import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { researchReportSourceGroups } from '../src/research-report-provenance.js';
import { buildResearchReport } from '../src/research-report.js';
import { researchReportResponseSchema } from '../src/research-api-contracts.js';
import { DurableResearchReports } from '../src/durable-research-reports.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { Store } from '../src/storage.js';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

test('source groups preserve origin and byte-identity cues separately', () => {
  const groups = researchReportSourceGroups([
    { url: 'https://example.org/a', sha256: hash('first') },
    { url: 'https://www.example.org/b', sha256: hash('second') },
    { url: 'https://other.example.net/c', sha256: hash('first') },
    { url: 'https://sub.example.org/d', sha256: hash('third') }
  ]);
  assert.deepEqual(groups, [
    { kind: 'shared-origin', sourceIndexes: [0, 1] },
    { kind: 'identical-content', sourceIndexes: [0, 2] }
  ]);
  assert.throws(() => researchReportSourceGroups([{ url: 'https://example.org/', sha256: 'invalid' }]));
});

test('draft and immutable final retain source independence observations', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Research'), sources = new RemoteResearchStore(store);
    const text = 'The station opened in 2024.';
    const urls = ['https://example.org/a', 'https://www.example.org/b', 'https://other.example.net/c'];
    const entries = urls.map((url, index) => {
      const content = index === 1 ? 'The station opened in 2024.\nAdditional detail.' : text;
      const saved = sources.save(project.id, { url, title: `Source ${index}`, text: content, sha256: hash(content),
        fetchedAt: new Date().toISOString(), modifiedAt: null, publishedAt: null, excerpts: [text] }, 0);
      return { claim: text, quote: text, citation: { sourceId: saved.sourceId, sha256: saved.sha256, startLine: 1, endLine: 1 } };
    });
    const reports = new DurableResearchReports(store), draft = await reports.create(project.id, 'Station', entries);
    const expected = [{ kind: 'shared-origin', sourceIndexes: [0, 1] }, { kind: 'identical-content', sourceIndexes: [0, 2] }];
    assert.deepEqual(draft.report.sourceGroups, expected);
    assert.ok(Value.Check(researchReportResponseSchema, draft.report));
    assert.match(draft.report.markdown, /Sources 1, 3 have identical saved text hashes/u);
    const reviewed = entries.map((entry, index) => ({ ...entry, review: { key: draft.report.entries[index]!.reviewKey, decision: 'accept' as const } }));
    await reports.update(project.id, draft.id, 1, 'Station', reviewed);
    const final = await reports.finalize(project.id, draft.id, 2);
    assert.deepEqual(final.report.sourceGroups, expected);
    assert.match(final.report.markdown, /do not establish independent confirmation/u);
    assert.equal(final.report.ready, true);
  } finally { store.close(); }
});

test('missing sources do not receive provenance groups', async () => {
  const entry = { claim: 'A claim', quote: 'A source quotation', citation: { sourceId: '1', sha256: hash('x'), startLine: 1, endLine: 1 } };
  const report = await buildResearchReport('project', [entry], 'draft', async () => undefined);
  assert.deepEqual(report.sourceGroups, []);
});
