import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { ModelRegistry } from '../src/models.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { Store } from '../src/storage.js';

test('remote sources require consent and policy and participate in scoped cited research', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Research'), other = store.createProject('Other');
  const text = 'The measured latency is 24 milliseconds.';
  const sha256 = createHash('sha256').update(text).digest('hex');
  const remote = new RemoteResearchStore(store);
  const source = remote.save(project.id, { url: 'https://docs.example.org/guide', title: 'Guide', text, sha256,
    excerpts: [text], fetchedAt: new Date().toISOString(), modifiedAt: null, publishedAt: null }, 0);
  let calls = 0;
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture' }] });
      calls++;
      const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
      assert.ok(body.messages.some(message => message.content.includes(text)));
      return Response.json({ choices: [{ message: { content: 'Latency is 24 milliseconds. [[ECHA-CITATION:S1]]' } }] });
    }) as typeof fetch);
  const token = 'remote-research-test-token-0000000000000000';
  const app = createApi(store, token, registry);
  const request = (path: string, method = 'GET', body?: unknown) => app.request(path, { method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  try {
    const root = `/v1/projects/${project.id}/research/sources`;
    assert.equal((await app.request(root)).status, 401);
    assert.equal((await request(root, 'POST', { url: 'https://docs.example.org/guide', consent: false })).status, 400);
    assert.equal((await request(`${root}/${source.sourceId}`, 'DELETE')).status, 200);
    assert.equal((await request(`/v1/projects/${other.id}/knowledge/sources/${source.sourceId}?sha256=${sha256}`)).status, 404);
    assert.equal((await request(`/v1/projects/${project.id}/knowledge/sources/${source.sourceId}?sha256=${sha256}`)).status, 404);
    const saved = remote.save(project.id, { url: 'https://docs.example.org/guide', title: 'Guide', text, sha256,
      excerpts: [text], fetchedAt: new Date().toISOString(), modifiedAt: null, publishedAt: null }, 0);
    const preview = await request(`/v1/projects/${project.id}/knowledge/sources/${saved.sourceId}?sha256=${sha256}`);
    assert.equal(preview.status, 200);
    const addStatement = (url: string, content: string) => remote.save(project.id, { url, title: 'Statement', text: content,
      sha256: createHash('sha256').update(content).digest('hex'), excerpts: [content], fetchedAt: new Date().toISOString(),
      modifiedAt: null, publishedAt: null }, 0);
    const affirmative = addStatement('https://docs.example.org/available', 'The service is available.');
    const negative = addStatement('https://other.example.org/unavailable', 'The service is not available.');
    const comparison = await request(`/v1/projects/${project.id}/research/compare`);
    assert.equal(comparison.status, 200);
    const report = await comparison.json() as { passageComparisons: Array<{ statements: Array<{ support: { sourceId: string; sha256: string } }> }> };
    assert.deepEqual(new Set(report.passageComparisons[0]?.statements.map(s => s.support.sourceId)), new Set([affirmative.sourceId, negative.sourceId]));
    assert.equal((await request(`/v1/projects/${other.id}/research/compare`)).status, 200);
    const conversation = store.createConversation(project.id, 'Research', undefined, false, 'research');
    const result = await request('/v1/chat', 'POST', { projectId: project.id, conversationId: conversation.id,
      privacy: 'cloud-assisted', messages: [{ role: 'user', content: 'latency' }] });
    assert.equal(result.status, 200, await result.clone().text());
    const answer = await result.json() as { citations: Array<{ sourceId: string }> };
    assert.equal(answer.citations[0]?.sourceId, saved.sourceId); assert.equal(calls, 1);
    const local = await request('/v1/chat', 'POST', { projectId: project.id, conversationId: conversation.id,
      privacy: 'local-only', messages: [{ role: 'user', content: 'latency' }] });
    assert.equal(local.status, 422);
  } finally { app.dispose(); registry.dispose(); store.close(); }
});
