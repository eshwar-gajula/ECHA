import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { parseDocument } from '../src/documents.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { durableResearchReportSchema, researchCompareSchema, researchCitationAuditResponseSchema } from '../src/research-api-contracts.js';
import { Store } from '../src/storage.js';

const sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

// This is an offline acceptance exercise. The HTTPS URLs and source contents are
// synthetic saved snapshots, not evidence of a live publisher or web fetch.
test('research report and local knowledge remain scoped and verifiable across restart and changes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-research-knowledge-'));
  const workspace = join(dir, 'workspace'), db = join(dir, 'echa.db');
  mkdirSync(workspace);
  const file = join(workspace, 'measurements.md');
  writeFileSync(file, 'The station served 120 passengers on Monday.\n');
  const oldBoundary = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = dir;
  const token = randomBytes(32).toString('hex');
  let store = new Store(db), api = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const request = (path: string, method = 'GET', body?: unknown, extra: Record<string, string> = {}) => api.request(path, {
    method, headers: { ...headers, ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  try {
    const project = store.createProject('Research acceptance'), other = store.createProject('Unrelated');
    const base = `/v1/projects/${project.id}`, foreign = `/v1/projects/${other.id}`;
    const sources = new RemoteResearchStore(store);
    const facts = ['The station served 120 passengers on Monday.', 'The station opened in 2024.'];
    const saved = facts.map((text, index) => sources.save(project.id, {
      url: `https://example.org/fixture/${index + 1}`, title: `Synthetic source ${index + 1}`,
      text, sha256: sha(text), fetchedAt: '2025-01-02T00:00:00.000Z', modifiedAt: null, publishedAt: null, excerpts: [text]
    }, 0));
    const entries = saved.map((source, index) => ({ claim: facts[index]!, quote: facts[index]!,
      citation: { sourceId: source.sourceId, sha256: source.sha256, startLine: 1, endLine: 1 } }));
    assert.equal((await api.request(`${base}/research/compare`)).status, 401);
    const comparison = await request(`${base}/research/compare?${new URLSearchParams(saved.map(source => ['sourceId', source.sourceId]))}`);
    assert.equal(comparison.status, 200);
    const compared: unknown = await comparison.json(); assert.ok(Value.Check(researchCompareSchema, compared));
    assert.deepEqual(compared.sources.map(source => source.sourceId), saved.map(source => source.sourceId));
    assert.equal((await request(`${foreign}/research/compare?sourceId=${saved[0]!.sourceId}`)).status, 409);
    const audit = await request(`${base}/research/citation-audit`, 'POST', { claims: entries });
    assert.equal(audit.status, 200);
    const audited: unknown = await audit.json(); assert.ok(Value.Check(researchCitationAuditResponseSchema, audited));
    assert.deepEqual(audited.results.map(result => result.claimEvidence), ['verbatim-statement', 'verbatim-statement']);
    for (const source of saved) {
      const preview = await request(`${base}/knowledge/sources/${source.sourceId}?sha256=${source.sha256}&startLine=1&endLine=1`);
      assert.equal(preview.status, 200);
      assert.equal((await preview.json() as { source: { content: string } }).source.content, facts[saved.indexOf(source)]);
      assert.equal((await request(`${foreign}/knowledge/sources/${source.sourceId}?sha256=${source.sha256}`)).status, 404);
    }
    const created = await request(`${base}/research/reports`, 'POST', { title: 'Station report', entries }, { 'idempotency-key': 'acceptance-report' });
    assert.equal(created.status, 201);
    const draft: unknown = await created.json(); assert.ok(Value.Check(durableResearchReportSchema, draft));
    const reportPath = `${base}/research/reports/${draft.id}`;
    assert.equal((await request(`${reportPath}/finalize`, 'POST', { expectedRevision: 1 })).status, 409);
    const reviewed = entries.map((entry, index) => ({ ...entry, review: { key: draft.report.entries[index]!.reviewKey, decision: 'accept' } }));
    assert.equal((await request(reportPath, 'PUT', { expectedRevision: 1, title: 'Station report', entries: reviewed })).status, 200);
    const finalized = await request(`${reportPath}/finalize`, 'POST', { expectedRevision: 2 });
    assert.equal(finalized.status, 200);
    const final: unknown = await finalized.json(); assert.ok(Value.Check(durableResearchReportSchema, final));
    assert.equal(final.state, 'final'); assert.match(final.receiptSha256 ?? '', /^[a-f0-9]{64}$/u);
    const sync = await request(`${base}/knowledge/sync`, 'POST', { workspaceRoot: workspace }); assert.equal(sync.status, 200);
    const search = async () => {
      const response = await request(`${base}/knowledge/search?q=passengers`); assert.equal(response.status, 200);
      return await response.json() as { results: Array<{ sourceId: string; sha256: string; excerpt: string }>; needsSync: boolean; staleCount: number };
    };
    const before = await search(); assert.equal(before.results.length, 1);
    const local = before.results[0]!;
    assert.equal((await request(`${foreign}/knowledge/search?q=passengers`)).status, 200);
    assert.deepEqual((await (await request(`${foreign}/knowledge/search?q=passengers`)).json() as { results: unknown[] }).results, []);
    await api.dispose(); store.close(); store = new Store(db); api = createApi(store, token);
    const reloaded = await request(reportPath); assert.equal(reloaded.status, 200);
    assert.deepEqual(await reloaded.json(), final, 'immutable receipt and cited versions survive restart');
    const exported = await request(`${reportPath}/export/docx?revision=${final.revision}`); assert.equal(exported.status, 200);
    const bytes = new Uint8Array(await exported.arrayBuffer());
    assert.equal(exported.headers.get('x-echa-content-sha256'), sha(bytes));
    const text = (await parseDocument({ name: 'station.docx', bytes })).chunks.map(chunk => chunk.text).join('\n');
    for (const source of saved) assert.ok(text.includes(source.url), 'export contains each reference URL');
    assert.ok(text.includes(final.receiptSha256!));
    writeFileSync(file, 'The station served 125 passengers on Monday.\n');
    const stale = await search(); assert.deepEqual(stale.results, []); assert.equal(stale.needsSync, true);
    assert.equal((await request(`${base}/knowledge/sources/${local.sourceId}?sha256=${local.sha256}`)).status, 410);
    assert.equal((await request(`${base}/knowledge/sync`, 'POST', { workspaceRoot: workspace })).status, 200);
    assert.match((await search()).results[0]!.excerpt, /125/u);
    unlinkSync(file);
    const deleted = await search(); assert.deepEqual(deleted.results, []); assert.equal(deleted.needsSync, true);
    assert.equal((await request(`${base}/knowledge/sync`, 'POST', { workspaceRoot: workspace })).status, 200);
    assert.deepEqual((await search()).results, []);
    assert.equal((await request(`${base}/research/sources/${saved[0]!.sourceId}`, 'DELETE')).status, 200);
    assert.equal((await request(`${base}/knowledge/sources/${saved[0]!.sourceId}?sha256=${saved[0]!.sha256}`)).status, 404);
    const historical = await request(reportPath); assert.equal(historical.status, 200);
    assert.equal((await historical.json() as { receiptSha256: string }).receiptSha256, final.receiptSha256);
    store.setProjectPrivacyPolicy(project.id, 0, 'local-only');
    assert.equal((await request(reportPath)).status, 403);
    assert.equal((await request(`${base}/research/compare`)).status, 403);
  } finally {
    await api.dispose(); store.close();
    if (oldBoundary === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = oldBoundary;
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
