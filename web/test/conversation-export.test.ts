import assert from 'node:assert/strict';
import test from 'node:test';
import type { Conversation, Message } from '../src/api';
import { exportConversation, MAX_EXPORT_PAGES } from '../src/conversation-export';

const conversation: Conversation = { id: 'c', projectId: 'p', title: 'Example', parentId: null,
  createdAt: '2026-01-01T00:00:00Z', archivedAt: null, deletedAt: null, isTemporary: false, expiresAt: null, mode: 'chat' };
const message = (id: string, conversationId = 'c'): Message => ({ id, conversationId, role: 'user',
  content: 'Message ' + id, createdAt: '2026-01-01T00:00:0' + id + 'Z' });

test('exports complete scoped history in order using the same cancellation signal', async () => {
  const signal = new AbortController().signal, calls: Array<string | undefined> = [];
  const result = await exportConversation(async (project, id, before, received) => {
    assert.equal(project, 'p'); assert.equal(id, 'c'); assert.equal(received, signal); calls.push(before);
    return before ? { messages: [message('1')], nextBefore: null } : { messages: [message('2')], nextBefore: '2' };
  }, conversation, signal);
  assert.deepEqual(calls, [undefined, '2']);
  assert.equal(result.version, 1); assert.deepEqual(result.messages.map(item => item.id), ['1', '2']);
});

test('refuses temporary, foreign, repeated, oversized, cyclic and cancelled exports', async () => {
  const signal = new AbortController().signal;
  await assert.rejects(exportConversation(async () => { throw new Error('unexpected'); },
    { ...conversation, isTemporary: true }, signal), /TEMPORARY/u);
  await assert.rejects(exportConversation(async () => { throw new Error('unexpected'); },
    { ...conversation, deletedAt: '2026-01-02T00:00:00Z' }, signal), /DELETED/u);
  await assert.rejects(exportConversation(async () => ({ messages: [message('1', 'other')], nextBefore: null }), conversation, signal), /INVALID_PAGE/u);
  await assert.rejects(exportConversation(async () => ({ messages: [message('1'), message('1')], nextBefore: null }), conversation, signal), /INVALID_PAGE/u);
  await assert.rejects(exportConversation(async () => ({ messages: [{ ...message('1'), content: 'x'.repeat(8 * 1024 * 1024) }], nextBefore: null }), conversation, signal), /EXPORT_LIMIT/u);
  let count = 0;
  await assert.rejects(exportConversation(async () => { const id = String(++count); return { messages: [message(id)], nextBefore: id }; }, conversation, signal), /EXPORT_LIMIT/u);
  assert.equal(count, MAX_EXPORT_PAGES);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(exportConversation(async () => { throw new Error('unexpected'); }, conversation, controller.signal), { name: 'AbortError' });
});
