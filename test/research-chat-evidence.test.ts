import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { ModelRegistry } from '../src/models.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { Store } from '../src/storage.js';

test('research chat describes saved remote evidence accurately in streamed and ordinary turns', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Research'), other = store.createProject('Other');
  const text = 'The measured latency is 24 milliseconds.';
  const sources = new RemoteResearchStore(store);
  const saved = sources.save(project.id, { url: 'https://docs.example.org/latency', title: 'Latency', text,
    sha256: createHash('sha256').update(text).digest('hex'), excerpts: [text], fetchedAt: new Date().toISOString(),
    modifiedAt: null, publishedAt: null }, 0);
  const requests: Array<Array<{ role: string; content: string }>> = [];
  const registry = new ModelRegistry([{ id: 'fixture', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture' }] });
      const body = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }>; stream: boolean };
      requests.push(body.messages);
      if (body.stream) return new Response('data: {"choices":[{"delta":{"content":"Latency is 24 ms. [[ECHA-CITATION:S1]]"}}]}\n\ndata: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } });
      return Response.json({ choices: [{ message: { role: 'assistant', content: 'Latency is 24 ms. [[ECHA-CITATION:S1]]' } }] });
    }) as typeof fetch);
  const credential = randomBytes(32).toString('hex');
  const app = createApi(store, credential, registry);
  try {
    const conversation = store.createConversation(project.id, 'Research', undefined, false, 'research');
    const foreign = store.createConversation(other.id, 'Other', undefined, false, 'research');
    const request = (path: string, projectId: string, conversationId: string, privacy: string) => app.request(path, {
      method: 'POST', headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json' },
      body: JSON.stringify({ projectId, conversationId, privacy, messages: [{ role: 'user', content: 'What is the latency?' }] })
    });
    for (const path of ['/v1/chat', '/v1/chat/stream']) {
      const response = await request(path, project.id, conversation.id, 'cloud-assisted');
      assert.equal(response.status, 200);
      const body = await response.text();
      assert.ok(body.includes(saved.sourceId));
      const messages = requests.at(-1)!;
      assert.ok(messages.some(message => message.role === 'system' && message.content.includes('saved research snapshots') &&
        message.content.includes('publication dates')));
      assert.ok(messages.some(message => message.role === 'user' && message.content.includes(text)));
      assert.equal((await request(path, project.id, conversation.id, 'local-only')).status, 422);
      assert.equal((await request(path, other.id, foreign.id, 'cloud-assisted')).status, 422);
    }
    assert.equal(requests.length, 2, 'No inference is dispatched without accessible evidence.');
  } finally { app.dispose(); registry.dispose(); store.close(); }
});
