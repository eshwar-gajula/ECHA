import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { researchCompareSchema } from '../src/research-api-contracts.js';
import { researchComparisonTerms, researchComparisonWindow } from '../src/research-comparison-window.js';
import { Store } from '../src/storage.js';

test('focused comparisons select complete original lines beyond the default prefix', () => {
  const lines = [...Array.from({ length: 240 }, (_, i) => `Background section ${i}: unrelated introductory material.`),
    'Orchard irrigation latency is 24 ms.', 'The measurement was taken during winter.'];
  const window = researchComparisonWindow(lines.join('\r\n'), 'What is orchard irrigation latency?');
  assert.ok(window.startLine && window.endLine && window.startLine > 1 && window.endLine >= 241);
  assert.equal(window.lineCount, lines.length);
  assert.equal(window.content, lines.slice(window.startLine - 1, window.endLine).join('\n'));
  assert.equal(window.matchedTerms, 3);
  assert.ok(window.content.length <= 12_000);
});

test('focused comparisons omit absent and oversized matching lines and reject invalid focus', () => {
  assert.deepEqual(researchComparisonWindow('Unrelated text.', 'orchard latency'),
    { startLine: null, endLine: null, content: '', lineCount: 1, matchedTerms: 0 });
  assert.equal(researchComparisonWindow('orchard ' + 'x'.repeat(12_000), 'orchard').startLine, null);
  for (const focus of ['', 'what is the', 'a\nb', 'a'.repeat(301)]) assert.throws(() => researchComparisonTerms(focus), /INVALID_RESEARCH_FOCUS/u);
});

test('focused comparison API binds evidence to exact authorized saved versions and citable lines', async () => {
  const store = new Store(':memory:'), sources = new RemoteResearchStore(store), token = randomBytes(32).toString('hex');
  const app = createApi(store, token), headers = { authorization: `Bearer ${token}` };
  try {
    const project = store.createProject('Focused comparison'), other = store.createProject('Other');
    const save = (id: string, url: string, value: number) => {
      const text = [...Array.from({ length: 240 }, (_, i) => `Unrelated background section ${i}.`),
        `Orchard irrigation latency is ${value} ms.`].join('\n');
      return sources.save(id, { url, title: 'Report', text, sha256: createHash('sha256').update(text).digest('hex'), excerpts: [],
        fetchedAt: new Date().toISOString(), modifiedAt: null, publishedAt: null }, 0);
    };
    const a = save(project.id, 'https://one.example.org/report', 24), b = save(project.id, 'https://two.example.net/report', 30);
    const foreign = save(other.id, 'https://other.example.com/report', 42);
    const base = `/v1/projects/${project.id}/research/compare`;
    const query = new URLSearchParams([['sourceId', a.sourceId], ['sourceId', b.sourceId], ['focus', 'orchard irrigation latency']]);
    const response = await app.request(`${base}?${query}`, { headers });
    assert.equal(response.status, 200);
    const result: unknown = await response.json();
    assert.ok(Value.Check(researchCompareSchema, result));
    assert.equal(result.disagreements.length, 1);
    assert.deepEqual(result.disagreements[0]?.statements.map(s => s.support.startLine), [241, 241]);
    assert.deepEqual(result.focusCoverage?.map(s => [s.sourceId, s.sha256]), [[a.sourceId, a.sha256], [b.sourceId, b.sha256]]);
    assert.ok(result.focusCoverage?.every(s => s.startLine && s.endLine && s.endLine >= 241));
    const preview = await app.request(`/v1/projects/${project.id}/knowledge/sources/${a.sourceId}?sha256=${a.sha256}&startLine=241&endLine=241`, { headers });
    assert.equal(preview.status, 200);
    for (const suffix of ['?focus=', '?focus=what+is+the', '?focus=orchard&focus=latency', '?focus=' + 'x'.repeat(301)]) {
      assert.equal((await app.request(base + suffix, { headers })).status, 400);
    }
    assert.equal((await app.request(`${base}?sourceId=${foreign.sourceId}&focus=orchard`, { headers })).status, 409);
    assert.ok(store.setProjectPrivacyPolicy(project.id, 0, 'local-only'));
    assert.equal((await app.request(`${base}?${query}`, { headers })).status, 403);
  } finally { await app.dispose(); store.close(); }
});
