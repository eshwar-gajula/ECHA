import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { ConversationRequestLeases } from '../src/conversation-request-leases.js';
import type { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

test('request leases isolate scopes, follow cancellation, reconcile and dispose', () => {
  const writable = new Set(['p/a', 'p/b']);
  const leases = new ConversationRequestLeases((p, c) => writable.has(`${p}/${c}`));
  const parent = new AbortController();
  const a = leases.acquire({ projectId: 'p', conversationId: 'a' }, parent.signal);
  const b = leases.acquire({ projectId: 'p', conversationId: 'b' }, parent.signal);
  const released = leases.acquire({ projectId: 'p', conversationId: 'a' }, parent.signal);
  released.release();
  leases.cancel('other', 'a');
  assert.equal(a.signal.aborted, false);
  writable.delete('p/a'); leases.reconcile();
  assert.equal(a.signal.aborted, true);
  assert.equal(released.signal.aborted, false);
  assert.equal(b.signal.aborted, false);
  assert.equal(leases.acquire({ projectId: 'p', conversationId: 'a' }, parent.signal).signal.aborted, true);
  parent.abort('client disconnected');
  assert.equal(b.signal.reason, 'client disconnected');
  const last = leases.acquire({ projectId: 'p', conversationId: 'b' }, new AbortController().signal);
  leases.dispose();
  assert.equal(last.signal.aborted, true);
});

test('Trash cancels direct local and cloud requests without affecting another conversation', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Lease scope');
  const first = store.createConversation(project.id, 'First');
  const second = store.createConversation(project.id, 'Second');
  const calls: Array<{ signal: AbortSignal; finish: () => void }> = [];
  const registry = { chat: async (_privacy: unknown, _messages: unknown, _model: unknown, _provider: unknown, signal: AbortSignal) =>
    new Promise(resolve => calls.push({ signal, finish: () => resolve({ choices: [{ message: { role: 'assistant', content: 'private answer' } }] }) }))
  } as unknown as ModelRegistry;
  const token = randomUUID();
  const app = createApi(store, token, registry);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const start = (conversationId: string, privacy: string) => app.request('/v1/chat', { method: 'POST', headers,
    body: JSON.stringify({ projectId: project.id, conversationId, privacy, messages: [{ role: 'user', content: 'Question' }] }) });
  try {
    const pending = [start(first.id, 'local-only'), start(first.id, 'cloud-assisted'), start(second.id, 'local-only')];
    for (let i = 0; i < 100 && calls.length < 3; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(calls.length, 3);
    const deleted = await app.request(`/v1/projects/${project.id}/conversations/${first.id}`, { method: 'DELETE', headers });
    assert.equal(deleted.status, 200);
    assert.deepEqual(calls.map(call => call.signal.aborted), [true, true, false]);
    calls.forEach(call => call.finish()); // Even a provider ignoring abort cannot return deleted content.
    const responses = await Promise.all(pending);
    assert.deepEqual(responses.map(response => response.status), [409, 409, 200]);
    assert.ok(!(await responses[0]!.text()).includes('private answer'));
  } finally { await app.dispose(); store.close(); }
});

test('archiving interrupts an already-open direct stream', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Stream lease');
  const conversation = store.createConversation(project.id, 'Stream');
  let signal: AbortSignal | undefined;
  let cancelled = false;
  const registry = { streamChat: async (_privacy: unknown, _messages: unknown, _model: unknown, incoming: AbortSignal) => {
    signal = incoming;
    return new Response(new ReadableStream<Uint8Array>({ cancel() { cancelled = true; } }));
  } } as unknown as ModelRegistry;
  const token = randomUUID();
  const app = createApi(store, token, registry);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const stream = await app.request('/v1/chat/stream', { method: 'POST', headers,
      body: JSON.stringify({ projectId: project.id, conversationId: conversation.id, messages: [{ role: 'user', content: 'Question' }] }) });
    assert.equal(stream.status, 200);
    const reading = stream.text();
    const archived = await app.request(`/v1/projects/${project.id}/conversations/${conversation.id}/archive`, { method: 'POST', headers });
    assert.equal(archived.status, 200);
    assert.equal(signal?.aborted, true);
    await assert.rejects(reading, /CONVERSATION_READONLY/u);
    assert.equal(cancelled, true);
  } finally { await app.dispose(); store.close(); }
});

test('a direct response rechecks scope after deletion outside this gateway', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('External deletion');
  const conversation = store.createConversation(project.id, 'External');
  let finish: (() => void) | undefined;
  const registry = { chat: async () => new Promise(resolve => {
    finish = () => resolve({ choices: [{ message: { role: 'assistant', content: 'private answer' } }] });
  }) } as unknown as ModelRegistry;
  const token = randomUUID();
  const app = createApi(store, token, registry);
  try {
    const pending = app.request('/v1/chat', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ projectId: project.id, conversationId: conversation.id, messages: [{ role: 'user', content: 'Question' }] }) });
    for (let i = 0; i < 100 && !finish; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok(finish);
    store.deleteConversation(project.id, conversation.id);
    finish();
    const response = await pending;
    assert.equal(response.status, 409);
    assert.ok(!(await response.text()).includes('private answer'));
  } finally { await app.dispose(); store.close(); }
});

test('an external archive and restore invalidates an in-flight response', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('External archive');
  const conversation = store.createConversation(project.id, 'External');
  let finish: (() => void) | undefined;
  const registry = { chat: async () => new Promise(resolve => {
    finish = () => resolve({ choices: [{ message: { role: 'assistant', content: 'private answer' } }] });
  }) } as unknown as ModelRegistry;
  const token = randomUUID();
  const app = createApi(store, token, registry);
  try {
    const pending = app.request('/v1/chat', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ projectId: project.id, conversationId: conversation.id, messages: [{ role: 'user', content: 'Question' }] }) });
    for (let i = 0; i < 100 && !finish; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok(finish);
    store.setConversationArchived(project.id, conversation.id, true);
    store.setConversationArchived(project.id, conversation.id, false);
    finish();
    const response = await pending;
    assert.equal(response.status, 409);
    assert.ok(!(await response.text()).includes('private answer'));
  } finally { await app.dispose(); store.close(); }
});
