import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { Store } from '../src/storage.js';

test('comparison returns hash-bound cross-host cues only for the requested project', async () => {
  const store = new Store(':memory:'), project = store.createProject('Research'), other = store.createProject('Other');
  const sources = new RemoteResearchStore(store);
  const token = randomBytes(32).toString('hex');
  const api = createApi(store, token);
  const sentence = 'The city opened three new bicycle routes during the summer transport programme.';
  const save = (projectId: string, url: string) => sources.save(projectId, { url, title: 'Report', text: sentence,
    sha256: createHash('sha256').update(sentence).digest('hex'), excerpts: [sentence],
    fetchedAt: new Date().toISOString(), modifiedAt: null, publishedAt: null }, 0);
  try {
    const a = save(project.id, 'https://news.example.org/report');
    const b = save(project.id, 'https://city.example.net/report');
    save(other.id, 'https://other.example.com/report');
    const request = (id: string) => api.request(`/v1/projects/${id}/research/compare`, { headers: { authorization: `Bearer ${token}` } });
    const response = await request(project.id);
    assert.equal(response.status, 200);
    const report = await response.json() as { passageOverlaps: Array<{ supports: Array<{ sourceId: string; sha256: string; startLine: number; endLine: number; quote: string }> }> };
    assert.equal(report.passageOverlaps.length, 1);
    assert.deepEqual(new Set(report.passageOverlaps[0]?.supports.map(s => s.sourceId)), new Set([a.sourceId, b.sourceId]));
    for (const support of report.passageOverlaps[0]!.supports) {
      assert.equal(support.sha256, a.sha256); assert.equal(support.quote, sentence);
      const preview = await api.request(`/v1/projects/${project.id}/knowledge/sources/${support.sourceId}?sha256=${support.sha256}&startLine=${support.startLine}&endLine=${support.endLine}`,
        { headers: { authorization: `Bearer ${token}` } });
      assert.equal(preview.status, 200);
    }
    const isolated = await (await request(other.id)).json() as { passageOverlaps: unknown[] };
    assert.deepEqual(isolated.passageOverlaps, []);
  } finally { api.dispose(); store.close(); }
});

test('comparison flags identical saved content across hosts without exposing other projects', async () => {
  const store = new Store(':memory:'), project = store.createProject('Research'), other = store.createProject('Other');
  const sources = new RemoteResearchStore(store);
  const token = randomBytes(32).toString('hex');
  const api = createApi(store, token);
  const text = 'Rate: 5';
  const save = (projectId: string, url: string) => sources.save(projectId, { url, title: 'Report', text,
    sha256: createHash('sha256').update(text).digest('hex'), excerpts: [text],
    fetchedAt: new Date().toISOString(), modifiedAt: null, publishedAt: null }, 0);
  try {
    const first = save(project.id, 'https://news.example.org/report');
    const second = save(project.id, 'https://city.example.net/report');
    const privateSource = save(other.id, 'https://other.example.com/report');
    const response = await api.request(`/v1/projects/${project.id}/research/compare`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    const report = await response.json() as { sources: Array<{ sourceId: string; observations: string[] }> };
    const observations = new Map(report.sources.map(source => [source.sourceId, source.observations.join(' ')]));
    assert.match(observations.get(first.sourceId) ?? '', new RegExp('hash also appears in source ' + second.sourceId, 'u'));
    assert.match(observations.get(second.sourceId) ?? '', new RegExp('hash also appears in source ' + first.sourceId, 'u'));
    assert.equal(observations.has(privateSource.sourceId), false);
  } finally { await api.dispose(); store.close(); }
});
