import assert from 'node:assert/strict';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

test('chat provenance receipts bind the actual route to the exact assistant message', async () => {
  const store = new Store(':memory:');
  const registry = new ModelRegistry([{ id: 'fixture', kind: 'local', baseUrl: 'http://127.0.0.1:12345/v1' }],
    (async input => String(input).endsWith('/models') ? Response.json({ data: [{ id: 'model-a', capabilities: ['chat'] }] })
      : Response.json({ choices: [{ message: { role: 'assistant', content: 'Answer' } }] })) as typeof fetch);
  const token = 'test-session-'.repeat(4);
  const app = createApi(store, token, registry);
  const project = store.createProject('Fixture');
  const conversation = store.createConversation(project.id, 'Fixture');
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const response = await app.request('/v1/chat', { method: 'POST', headers, body: JSON.stringify({ privacy: 'local-only',
      projectId: project.id, conversationId: conversation.id, messages: [{ role: 'user', content: 'Question' }] }) });
    assert.equal(response.status, 200);
    const body = await response.json() as { modelProvenance: unknown; citationReceipt: string };
    assert.deepEqual(body.modelProvenance, { providerId: 'fixture', model: 'model-a', kind: 'local' });
    assert.ok(body.citationReceipt);
    const path = `/v1/projects/${project.id}/conversations/${conversation.id}/messages`;
    const save = (content: string, extra = {}) => app.request(path, { method: 'POST', headers: { ...headers, 'idempotency-key': 'save-1' },
      body: JSON.stringify({ role: 'assistant', content, citationReceipt: body.citationReceipt, ...extra }) });
    assert.equal((await save('changed')).status, 409);
    assert.equal((await save('Answer', { modelProvenance: body.modelProvenance })).status, 400);
    assert.equal((await save('Answer')).status, 201);
    assert.equal((await save('Answer')).status, 201);
    assert.deepEqual(store.listMessages(project.id, conversation.id)?.at(-1)?.modelProvenance, body.modelProvenance);
    const branch = store.createConversation(project.id, 'Branch', conversation.id);
    assert.deepEqual(store.listMessages(project.id, branch.id)?.at(-1)?.modelProvenance, body.modelProvenance);
  } finally { app.dispose(); registry.dispose(); store.close(); }
});
