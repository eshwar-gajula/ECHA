import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { researchCompareSchema, researchOpenApiPaths } from '../src/research-api-contracts.js';
import { Store } from '../src/storage.js';

test('comparison selects exact verified project versions in requested order beyond the default window', async () => {
  const store = new Store(':memory:'), sources = new RemoteResearchStore(store), token = randomBytes(32).toString('hex');
  const app = createApi(store, token), headers = { authorization: `Bearer ${token}` };
  try {
    const project = store.createProject('Comparison'), other = store.createProject('Other');
    const save = (projectId: string, i: number) => {
      const text = `The measured latency is ${i} milliseconds.`;
      return sources.save(projectId, { url: `https://example.org/report/${i}`, title: `Report ${i}`, text,
        sha256: createHash('sha256').update(text).digest('hex'), excerpts: [text], fetchedAt: new Date().toISOString(),
        modifiedAt: null, publishedAt: null }, 0);
    };
    const saved = Array.from({ length: 25 }, (_, i) => save(project.id, i + 1)), foreign = save(other.id, 99);
    const base = `/v1/projects/${project.id}/research/compare`;
    const request = (query = '') => app.request(base + query, { headers });
    assert.equal((await app.request(base)).status, 401);
    const defaultResponse = await request();
    const defaultReport = await defaultResponse.json() as { sources: Array<{ sourceId: string }>; truncated: boolean };
    assert.equal(defaultReport.sources.length, 20);
    assert.equal(defaultReport.truncated, true);
    assert.equal(defaultReport.sources.some(s => s.sourceId === saved[0]!.sourceId), false);
    const ids = [saved[0]!.sourceId, saved[24]!.sourceId, saved[1]!.sourceId];
    const selected = await request('?' + new URLSearchParams(ids.map(id => ['sourceId', id])).toString());
    assert.equal(selected.status, 200);
    assert.equal(selected.headers.get('cache-control'), 'private, no-store');
    const report: unknown = await selected.json();
    assert.ok(Value.Check(researchCompareSchema, report));
    assert.deepEqual(report.sources.map(s => [s.sourceId, s.sha256]), [saved[0]!, saved[24]!, saved[1]!].map(s => [s.sourceId, s.sha256]));
    assert.equal(report.truncated, false);
    for (const query of ['?sourceId=', '?sourceId=bad', '?unknown=1', `?sourceId=${ids[0]}&sourceId=${ids[0]}`,
      '?' + Array.from({ length: 21 }, (_, i) => `sourceId=${saved[i]!.sourceId}`).join('&')]) {
      const response = await request(query);
      assert.equal(response.status, 400, query);
    }
    for (const id of [foreign.sourceId, '4500000000000999']) {
      const response = await request(`?sourceId=${ids[0]}&sourceId=${id}`);
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), { error: 'RESEARCH_SOURCE_SELECTION_UNAVAILABLE' });
    }
    store.db.prepare('UPDATE remote_research_sources SET content=? WHERE project_id=? AND id=?')
      .run('corrupted', project.id, Number(ids[0]));
    assert.equal((await request(`?sourceId=${ids[0]}`)).status, 409, 'corrupt sources cannot be silently omitted');
    sources.delete(project.id, ids[2]!);
    assert.equal((await request(`?sourceId=${ids[2]}`)).status, 409, 'deleted selections fail closed');
    assert.ok(store.setProjectPrivacyPolicy(project.id, 0, 'local-only'));
    assert.equal((await request(`?sourceId=${ids[1]}`)).status, 403);
    assert.ok(researchOpenApiPaths['/v1/projects/{projectId}/research/compare'].get.parameters);
  } finally { app.dispose(); store.close(); }
});
