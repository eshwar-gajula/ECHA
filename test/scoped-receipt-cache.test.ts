import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import type { ModelRegistry } from '../src/models.js';
import { ScopedReceiptCache } from '../src/scoped-receipt-cache.js';
import { Store } from '../src/storage.js';

test('scope removal, expiry and external scope changes erase cached receipts', () => {
  let now = 1;
  const writable = new Set(['p/a', 'p/b', 'q/a']);
  const cache = new ScopedReceiptCache((p, c) => writable.has(`${p}/${c}`), () => now);
  const record = (projectId: string, conversationId: string) => ({ projectId, conversationId, expiresAt: 10 });
  try {
    cache.set('a', record('p', 'a')).set('b', record('p', 'b')).set('q', record('q', 'a'));
    cache.removeScope('p', 'a');
    assert.equal(cache.get('a'), undefined);
    assert.ok(cache.get('b')); assert.ok(cache.get('q'));
    writable.delete('p/b');
    assert.equal(cache.get('b'), undefined);
    writable.delete('q/a'); cache.sweep();
    assert.equal(cache.size, 0);
    writable.add('p/a'); cache.set('expired', record('p', 'a'));
    now = 10; cache.sweep();
    assert.equal(cache.size, 0);
    cache.set('late', record('p', 'a')); assert.equal(cache.size, 0);
  } finally { cache.dispose(); }
});

test('Trash or archive invalidates a receipt even after restoring the conversation', async () => {
  const store = new Store(':memory:');
  const registry = { chat: async (_p: unknown, _m: unknown, _model: unknown, _provider: unknown, _signal: unknown, _format: unknown,
    _effort: unknown, _route: unknown, provenance: (value: unknown) => void) => {
    provenance({ providerId: 'fixture', model: 'fixture-model', kind: 'local' });
    return { choices: [{ message: { role: 'assistant', content: 'Answer' } }] };
  } } as unknown as ModelRegistry;
  const token = randomUUID();
  const app = createApi(store, token, registry);
  const project = store.createProject('Receipt lifecycle');
  const conversation = store.createConversation(project.id, 'Private');
  const path = `/v1/projects/${project.id}/conversations/${conversation.id}`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    for (const action of ['trash', 'archive']) {
      const chat = await app.request('/v1/chat', { method: 'POST', headers, body: JSON.stringify({ projectId: project.id,
        conversationId: conversation.id, messages: [{ role: 'user', content: 'Question' }] }) });
      assert.equal(chat.status, 200);
      const result = await chat.json() as { citationReceipt: string };
      assert.ok(result.citationReceipt);
      const removed = await app.request(action === 'trash' ? path : `${path}/archive`, { method: action === 'trash' ? 'DELETE' : 'POST', headers });
      assert.equal(removed.status, 200);
      const restored = await app.request(`${path}/${action === 'trash' ? 'undelete' : 'restore'}`, { method: 'POST', headers });
      assert.equal(restored.status, 200);
      const save = await app.request(`${path}/messages`, { method: 'POST', headers: { ...headers, 'idempotency-key': 'save-1' },
        body: JSON.stringify({ role: 'assistant', content: 'Answer', citationReceipt: result.citationReceipt }) });
      assert.equal(save.status, 410);
    }
  } finally { await app.dispose(); store.close(); }
});

test('a receipt cannot survive an external archive and restore between cache sweeps', async () => {
  const store = new Store(':memory:');
  const registry = { chat: async (_p: unknown, _m: unknown, _model: unknown, _provider: unknown, _signal: unknown, _format: unknown,
    _effort: unknown, _route: unknown, provenance: (value: unknown) => void) => {
    provenance({ providerId: 'fixture', model: 'fixture-model', kind: 'local' });
    return { choices: [{ message: { role: 'assistant', content: 'Answer' } }] };
  } } as unknown as ModelRegistry;
  const token = randomUUID();
  const app = createApi(store, token, registry);
  const project = store.createProject('External receipt lifecycle');
  const conversation = store.createConversation(project.id, 'Private');
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const chat = await app.request('/v1/chat', { method: 'POST', headers, body: JSON.stringify({ projectId: project.id,
      conversationId: conversation.id, messages: [{ role: 'user', content: 'Question' }] }) });
    const result = await chat.json() as { citationReceipt: string };
    assert.ok(result.citationReceipt);
    store.setConversationArchived(project.id, conversation.id, true);
    store.setConversationArchived(project.id, conversation.id, false);
    const save = await app.request(`/v1/projects/${project.id}/conversations/${conversation.id}/messages`, {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'save-1' },
      body: JSON.stringify({ role: 'assistant', content: 'Answer', citationReceipt: result.citationReceipt }) });
    assert.equal(save.status, 410);
  } finally { await app.dispose(); store.close(); }
});
