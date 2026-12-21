import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import dns from 'node:dns/promises';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { mock, test } from 'node:test';
import { createApi } from '../src/api.js';
import { ModelRegistry } from '../src/models.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { DurableResearchReports } from '../src/durable-research-reports.js';
import { Store } from '../src/storage.js';

test('local-only projects can manage saved snapshots without fetching or sending them to a model', async () => {
  const store = new Store(':memory:');
  const credential = randomBytes(32).toString('hex');
  const project = store.createProject('Private research'), sources = new RemoteResearchStore(store);
  const text = 'The private latency observation is 24 milliseconds.';
  const sha256 = createHash('sha256').update(text).digest('hex');
  const saved = sources.save(project.id, { url: 'https://docs.example.org/latency', title: 'Private observation', text, sha256,
    excerpts: [text], fetchedAt: new Date().toISOString(), modifiedAt: null, publishedAt: null }, 0);
  const reports = new DurableResearchReports(store);
  const draft = await reports.create(project.id, 'Private report', [{ claim: text, quote: text,
    citation: { sourceId: saved.sourceId, sha256, startLine: 1, endLine: 1 } }]);
  const conversation = store.createConversation(project.id, 'Local chat');
  store.setProjectPrivacyPolicy(project.id, 0, 'local-only');
  const network = () => { throw new Error('Unexpected external research network access'); };
  const dnsSpy = mock.method(dns, 'resolve4', network), httpsSpy = mock.method(https, 'request', network);
  syncBuiltinESMExports();
  const dispatched: string[] = [];
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture' }] });
      dispatched.push(String(init?.body));
      if (JSON.parse(String(init?.body)).stream) return new Response('data: {"choices":[{"delta":{"content":"No saved evidence used."}}]}\n\ndata: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } });
      return Response.json({ choices: [{ message: { role: 'assistant', content: 'No saved evidence used.' } }] });
    }) as typeof fetch);
  const app = createApi(store, credential, registry);
  const request = (path: string, method = 'GET', body?: unknown) => app.request(path, { method,
    headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  try {
    const base = `/v1/projects/${project.id}`;
    const list = await request(`${base}/research/sources`);
    assert.equal(list.status, 200);
    assert.equal((await list.json() as { sources: Array<{ sourceId: string }> }).sources[0]?.sourceId, saved.sourceId);
    const preview = await request(`${base}/knowledge/sources/${saved.sourceId}?sha256=${sha256}`);
    assert.equal(preview.status, 200);
    assert.equal((await preview.json() as { source: { content: string } }).source.content, text);
    assert.equal((await request(`${base}/research/sources`, 'POST', { url: saved.url, consent: true })).status, 403);
    assert.equal((await request(`${base}/research/sources/${saved.sourceId}/recheck`, 'POST', { sha256, consent: true })).status, 403);
    const reportBase = `${base}/research/reports`;
    const metadata = await request(reportBase);
    assert.equal(metadata.status, 200);
    const listed = await metadata.json() as { reports: Array<Record<string, unknown>> };
    assert.equal(listed.reports[0]?.id, draft.id);
    assert.ok(!JSON.stringify(listed).includes(text), 'metadata does not expose report contents');
    assert.equal((await request(`${reportBase}/${draft.id}`)).status, 403);
    assert.equal((await request(`${reportBase}/${draft.id}`, 'DELETE', { expectedRevision: 2 })).status, 409);
    assert.equal((await request(`${reportBase}/${draft.id}`, 'DELETE', { expectedRevision: 1 })).status, 200);
    assert.equal((await request(`${reportBase}/${draft.id}`, 'DELETE', { expectedRevision: 1 })).status, 404);
    for (const path of ['/v1/chat', '/v1/chat/stream']) {
      const chat = await request(path, 'POST', { projectId: project.id, conversationId: conversation.id, privacy: 'local-only',
        messages: [{ role: 'user', content: 'What is latency?' }] });
      assert.equal(chat.status, 200); await chat.text();
      assert.equal((await request(path, 'POST', { projectId: project.id, conversationId: conversation.id, privacy: 'cloud-assisted',
        messages: [{ role: 'user', content: 'What is latency?' }] })).status, 403);
    }
    assert.equal(dispatched.length, 2);
    assert.ok(dispatched.every(body => !body.includes(text) && !body.includes(saved.url)));
    assert.equal((await request(`${base}/research/sources/${saved.sourceId}`, 'DELETE')).status, 200);
    assert.equal(dnsSpy.mock.callCount(), 0); assert.equal(httpsSpy.mock.callCount(), 0);
  } finally { app.dispose(); registry.dispose(); store.close(); mock.restoreAll(); syncBuiltinESMExports(); }
});
