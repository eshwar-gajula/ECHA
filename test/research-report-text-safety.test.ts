import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { buildResearchReport } from '../src/research-report.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { Store } from '../src/storage.js';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

test('report rejects deceptive controls in claims, quotes and source titles', async () => {
  const text = 'The station opened in 2024.';
  const source = { sourceId: '1', sha256: hash(text), title: 'Station', url: 'https://example.org/station', text };
  const entry = { claim: text, quote: text, citation: { sourceId: '1', sha256: hash(text), startLine: 1, endLine: 1 } };
  for (const control of ['\u202e', '\u2066', '\u200f', '\u0000', '\u0085']) {
    await assert.rejects(buildResearchReport('project', [{ ...entry, claim: text + control }], 'draft', async () => source), /INVALID_RESEARCH_REPORT/u);
    await assert.rejects(buildResearchReport('project', [{ ...entry, quote: text + control }], 'draft', async () => source), /INVALID_RESEARCH_REPORT/u);
    await assert.rejects(buildResearchReport('project', [entry], 'draft', async () => ({ ...source, title: 'Station' + control })), /INVALID_RESEARCH_REPORT/u);
  }
  const multiline = 'The station opened in 2024.\nThe service runs daily.';
  const result = await buildResearchReport('project', [{ ...entry, claim: 'The service runs daily.', quote: 'The service runs daily.',
    citation: { ...entry.citation, sha256: hash(multiline), startLine: 2, endLine: 2 } }], 'draft',
  async () => ({ ...source, text: multiline, sha256: hash(multiline) }));
  assert.equal(result.entries[0]?.status, 'supported-quote');
});

test('durable report API refuses control-bearing content without persisting a draft', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Research'), sources = new RemoteResearchStore(store);
  const text = 'The station opened in 2024.';
  const source = sources.save(project.id, { url: 'https://example.org/station', title: 'Station', text, sha256: hash(text),
    fetchedAt: new Date().toISOString(), modifiedAt: null, publishedAt: null, excerpts: [] }, 0);
  const token = randomBytes(32).toString('hex'), app = createApi(store, token);
  try {
    const response = await app.request(`/v1/projects/${project.id}/research/reports`, { method: 'POST', headers: {
      authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': 'report-control-test'
    }, body: JSON.stringify({ title: 'Report', entries: [{ claim: text + '\u202e', quote: text,
      citation: { sourceId: source.sourceId, sha256: source.sha256, startLine: 1, endLine: 1 } }] }) });
    assert.equal(response.status, 400);
    assert.equal(Number(store.db.prepare('SELECT count(*) AS n FROM research_reports WHERE project_id=?').get(project.id)?.n), 0);
  } finally { app.dispose(); store.close(); }
});
