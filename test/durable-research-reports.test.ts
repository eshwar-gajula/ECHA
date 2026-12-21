import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { DurableResearchReports } from '../src/durable-research-reports.js';
import { durableResearchReportSchema, durableResearchReportListSchema, durableResearchReportDeleteResponseSchema } from '../src/research-api-contracts.js';
import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import { projectExportSchema } from '../src/privacy-contracts.js';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const credential = randomBytes(32).toString('hex');
function fixture(store: Store) {
  const project = store.createProject('Research'), other = store.createProject('Other');
  const sources = new RemoteResearchStore(store);
  const entries = ['The station opened in 2024.', 'The service runs every day.'].map((quote, index) => {
    const source = sources.save(project.id, { url: `https://example.org/source-${index}`, title: `Source ${index}`,
      text: quote, sha256: hash(quote), fetchedAt: new Date().toISOString(), modifiedAt: null, publishedAt: null, excerpts: [quote] }, 0);
    return { claim: quote, quote, citation: { sourceId: source.sourceId, sha256: source.sha256, startLine: 1, endLine: 1 } };
  });
  return { project, other, sources, entries };
}
test('durable reports enforce auth, revisions, review, privacy and immutable receipts', async () => {
  const store = new Store(':memory:');
  try {
    const { project, other, sources, entries } = fixture(store);
    const api = createApi(store, credential);
    const base = `/v1/projects/${project.id}/research/reports`;
    const request = (path: string, method = 'GET', body?: unknown, auth = true) => api.request(path, {
      method, headers: { ...(auth ? { authorization: `Bearer ${credential}` } : {}), 'content-type': 'application/json',
        ...(method === 'POST' && path === base ? { 'idempotency-key': 'create-transit' } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    assert.equal((await request(base, 'GET', undefined, false)).status, 401);
    assert.equal((await request(base, 'POST', { title: 'Report', entries, extra: true })).status, 400);
    const created = await request(base, 'POST', { title: 'Transit', entries });
    assert.equal(created.status, 201); assert.match(created.headers.get('cache-control') ?? '', /no-store/u);
    const draft: unknown = await created.json();
    assert.ok(Value.Check(durableResearchReportSchema, draft));
    assert.equal(draft.state, 'draft'); assert.equal(draft.receiptSha256, null);
    const item = `${base}/${draft.id}`;
    const listed: unknown = await (await request(base)).json();
    assert.ok(Value.Check(durableResearchReportListSchema, listed)); assert.equal(listed.reports.length, 1);
    assert.equal((await request(`/v1/projects/${other.id}/research/reports/${draft.id}`)).status, 404);
    assert.equal((await request(`${item}/finalize`, 'POST', { expectedRevision: 1 })).status, 409);
    const reviewed = entries.map((entry, i) => ({ ...entry, review: { key: draft.report.entries[i]!.reviewKey, decision: 'accept' } }));
    const updated = await request(item, 'PUT', { expectedRevision: 1, title: 'Reviewed transit', entries: reviewed });
    assert.equal(updated.status, 200);
    assert.equal((await request(item, 'PUT', { expectedRevision: 1, title: 'Stale', entries })).status, 409);
    const response = await request(`${item}/finalize`, 'POST', { expectedRevision: 2 });
    assert.equal(response.status, 200);
    const final: unknown = await response.json(); assert.ok(Value.Check(durableResearchReportSchema, final));
    assert.equal(final.state, 'final'); assert.match(final.receiptSha256 ?? '', /^[a-f0-9]{64}$/u);
    assert.equal((await request(item, 'PUT', { expectedRevision: 3, title: 'Changed', entries })).status, 409);
    assert.throws(() => store.db.prepare('UPDATE research_reports SET title=? WHERE id=?').run('Changed', draft.id), /IMMUTABLE/u);
    sources.delete(project.id, entries[0]!.citation.sourceId);
    assert.equal((await request(item)).status, 200, 'historical receipt remains readable after source deletion');
    assert.equal(store.exportProject(project.id)?.researchReports.length, 1);
    store.setProjectPrivacyPolicy(project.id, 0, 'local-only');
    assert.equal((await request(base)).status, 200, 'local metadata management remains available');
    for (const [path, method, body] of [[item, 'GET', undefined], [base, 'POST', { title: 'X', entries }],
      [item, 'PUT', { expectedRevision: 3, title: 'X', entries }], [`${item}/finalize`, 'POST', { expectedRevision: 3 }]] as const) {
      assert.equal((await request(path, method, body)).status, 403);
    }
    assert.deepEqual(store.exportProject(project.id)?.researchReports, []);
  } finally { store.close(); }
});

test('source deletion blocks finalization and concurrent drafts use revision fencing', async () => {
  const store = new Store(':memory:');
  try {
    const { project, entries, sources } = fixture(store);
    const reports = new DurableResearchReports(store);
    const draft = await reports.create(project.id, 'Report', entries);
    const reviewed = entries.map((entry, i) => ({ ...entry, review: { key: draft.report.entries[i]!.reviewKey, decision: 'accept' as const } }));
    const updates = await Promise.allSettled([reports.update(project.id, draft.id, 1, 'A', reviewed), reports.update(project.id, draft.id, 1, 'B', reviewed)]);
    assert.equal(updates.filter(result => result.status === 'fulfilled').length, 1);
    const rejected = updates.find(result => result.status === 'rejected');
    assert.ok(rejected?.status === 'rejected'); assert.match(String(rejected.reason), /CONFLICT/u);
    sources.delete(project.id, entries[1]!.citation.sourceId);
    await assert.rejects(reports.finalize(project.id, draft.id, 2), /REVIEW_REQUIRED/u);
    assert.equal(reports.get(project.id, draft.id)?.state, 'draft');
  } finally { store.close(); }
});

test('report deletion is project-scoped, revision guarded and removes whole immutable receipts', async () => {
  const store = new Store(':memory:');
  try {
    const { project, other, entries, sources } = fixture(store);
    const reports = new DurableResearchReports(store);
    const draft = await reports.create(project.id, 'Draft', entries);
    const second = await reports.create(project.id, 'Final', entries);
    const reviewed = entries.map((entry, i) => ({ ...entry, review: { key: second.report.entries[i]!.reviewKey, decision: 'accept' as const } }));
    await reports.update(project.id, second.id, 1, 'Final', reviewed);
    const final = await reports.finalize(project.id, second.id, 2);
    const api = createApi(store, credential);
    const request = (projectId: string, id: string, body: unknown, auth = true) => api.request(`/v1/projects/${projectId}/research/reports/${id}`, {
      method: 'DELETE', headers: { ...(auth ? { authorization: `Bearer ${credential}` } : {}), 'content-type': 'application/json' }, body: JSON.stringify(body)
    });
    assert.equal((await request(project.id, draft.id, { expectedRevision: 1 }, false)).status, 401);
    assert.equal((await request(other.id, draft.id, { expectedRevision: 1 })).status, 404);
    assert.equal((await request(project.id, draft.id, { expectedRevision: 0 })).status, 400);
    assert.equal((await request(project.id, draft.id, { expectedRevision: 1, force: true })).status, 400);
    assert.equal((await request(project.id, final.id, { expectedRevision: 2 })).status, 409);
    assert.equal(reports.get(project.id, final.id)?.receiptSha256, final.receiptSha256);
    assert.equal(store.exportProject(project.id)?.researchReports.length, 2);
    assert.ok(Value.Check(projectExportSchema, store.exportProject(project.id)));
    const removed = await request(project.id, draft.id, { expectedRevision: 1 });
    assert.equal(removed.status, 200); assert.match(removed.headers.get('cache-control') ?? '', /no-store/u);
    assert.ok(Value.Check(durableResearchReportDeleteResponseSchema, await removed.json()));
    assert.equal((await request(project.id, draft.id, { expectedRevision: 1 })).status, 404);
    store.setProjectPrivacyPolicy(project.id, 0, 'local-only');
    assert.equal((await request(project.id, final.id, { expectedRevision: final.revision - 1 })).status, 409);
    assert.equal((await request(project.id, final.id, { expectedRevision: final.revision })).status, 200);
    store.setProjectPrivacyPolicy(project.id, 1, 'cloud-assisted');
    assert.equal(reports.get(project.id, final.id), undefined);
    assert.deepEqual(store.exportProject(project.id)?.researchReports, []);
    assert.ok(sources.readReportSource(project.id, entries[0]!.citation.sourceId), 'deleting a report does not delete source snapshots');
  } finally { store.close(); }
});

test('create retries bind original content, survive edits and restart, and never persist raw keys', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-research-idempotency-')), path = join(dir, 'echa.db');
  let store = new Store(path);
  try {
    const { project, other, entries } = fixture(store);
    let api = createApi(store, credential);
    const key = 'private-opaque-create-123456';
    const request = (projectId: string, body: unknown, idempotencyKey?: string) => api.request(`/v1/projects/${projectId}/research/reports`, {
      method: 'POST', headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json',
        ...(idempotencyKey === undefined ? {} : { 'idempotency-key': idempotencyKey }) }, body: JSON.stringify(body)
    });
    const body = { title: 'Transit', entries };
    assert.equal((await request(project.id, body)).status, 400);
    const responses = await Promise.all([request(project.id, body, key), request(project.id, body, key)]);
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 201]);
    const first = await responses[0]!.json() as { id: string; report: { entries: Array<{ reviewKey: string }> } };
    const second = await responses[1]!.json() as { id: string };
    assert.equal(first.id, second.id);
    const row = store.db.prepare('SELECT create_key_sha256 AS key,create_fingerprint_sha256 AS fingerprint FROM research_reports WHERE id=?').get(first.id);
    assert.match(String(row?.key), /^[a-f0-9]{64}$/u); assert.notEqual(row?.key, key); assert.match(String(row?.fingerprint), /^[a-f0-9]{64}$/u);
    assert.equal((await request(project.id, { ...body, title: 'Changed' }, key)).status, 409);
    const reports = new DurableResearchReports(store);
    const reviewed = entries.map((entry, i) => ({ ...entry, review: { key: first.report.entries[i]!.reviewKey, decision: 'accept' as const } }));
    await reports.update(project.id, first.id, 1, 'Updated', reviewed);
    await reports.finalize(project.id, first.id, 2);
    store.close(); store = new Store(path); api = createApi(store, credential);
    const replay = await request(project.id, body, key);
    assert.equal(replay.status, 200);
    const final: unknown = await replay.json(); assert.ok(Value.Check(durableResearchReportSchema, final));
    assert.equal(final.id, first.id); assert.equal(final.state, 'final'); assert.equal(final.title, 'Updated');
    assert.equal((await request(other.id, body, key)).status, 201, 'keys are scoped to projects');
    new DurableResearchReports(store).delete(project.id, first.id, final.revision);
    assert.equal((await request(project.id, body, key)).status, 201, 'deletion removes the key');
  } finally { store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('drafts reject likely credentials in title, claims and quotes before persistence', async () => {
  const store = new Store(':memory:');
  try {
    const { project, entries } = fixture(store);
    const reports = new DurableResearchReports(store);
    const secret = 'sk-' + 'a'.repeat(30);
    await assert.rejects(reports.create(project.id, secret, entries), /INVALID_RESEARCH_REPORT/u);
    await assert.rejects(reports.create(project.id, 'Title', [{ ...entries[0]!, claim: secret }]), /INVALID_RESEARCH_REPORT/u);
    await assert.rejects(reports.create(project.id, 'Title', [{ ...entries[0]!, quote: secret }]), /INVALID_RESEARCH_REPORT/u);
    const draft = await reports.create(project.id, 'Title', entries);
    await assert.rejects(reports.update(project.id, draft.id, 1, 'Title', [{ ...entries[0]!, claim: secret }]), /INVALID_RESEARCH_REPORT/u);
    assert.equal(reports.get(project.id, draft.id)?.revision, 1);
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM research_reports').get()?.n, 1);
  } finally { store.close(); }
});

test('version 70 migration and final receipt survive SQLite restart and reject tampering', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-research-receipt-')), path = join(dir, 'echa.db');
  let store = new Store(path);
  try {
    const { project, entries } = fixture(store);
    store.db.exec('DROP TABLE research_reports; PRAGMA user_version=70'); store.close();
    store = new Store(path);
    assert.equal(Number(store.db.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION);
    const reports = new DurableResearchReports(store);
    const draft = await reports.create(project.id, 'Report', entries);
    const reviewed = entries.map((entry, i) => ({ ...entry, review: { key: draft.report.entries[i]!.reviewKey, decision: 'accept' as const } }));
    await reports.update(project.id, draft.id, 1, 'Report', reviewed);
    const final = await reports.finalize(project.id, draft.id, 2);
    store.close(); store = new Store(path);
    assert.deepEqual(new DurableResearchReports(store).get(project.id, draft.id), final);
    store.db.exec('DROP TRIGGER research_reports_final_immutable');
    store.db.prepare('UPDATE research_reports SET title=? WHERE id=?').run('Tampered', draft.id);
    assert.throws(() => new DurableResearchReports(store).get(project.id, draft.id), /CORRUPT/u);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('repeated report migrations preserve records and reject inconsistent idempotency data', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-research-migration-')), path = join(dir, 'echa.db');
  let store = new Store(path);
  let opened = true;
  try {
    const { project, entries } = fixture(store);
    const created = await new DurableResearchReports(store).createIdempotent(project.id, 'Report', entries, 'original-key');
    store.db.exec('PRAGMA user_version=70'); store.close(); opened = false;
    store = new Store(path); opened = true;
    assert.equal(Number(store.db.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION);
    const replay = await new DurableResearchReports(store).createIdempotent(project.id, 'Report', entries, 'original-key');
    assert.equal(replay.record.id, created.record.id); assert.equal(replay.replayed, true);
    store.db.exec("UPDATE research_reports SET create_fingerprint_sha256='invalid'; PRAGMA user_version=71");
    store.close(); opened = false;
    assert.throws(() => new Store(path), /INVALID_RESEARCH_REPORT_SCHEMA/u);
  } finally { if (opened) store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
