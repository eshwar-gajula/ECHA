import assert from 'node:assert/strict';
import test from 'node:test';
import type { Message } from '../src/api';
import { loadConversationThroughMessage, MAX_MESSAGE_NAVIGATION_PAGES } from '../src/ui/conversation-message-navigation';

const message = (id: string, conversationId = 'c'): Message => ({ id, conversationId, role: 'user', content: id,
  createdAt: `2026-12-15T12:00:${id.padStart(2, '0')}.000Z` });

test('explicit navigation retrieves scoped pages through the matching message', async () => {
  const calls: Array<string | undefined> = [];
  const signal = new AbortController().signal;
  const result = await loadConversationThroughMessage(async (project, conversation, before, receivedSignal) => {
    assert.equal(project, 'p'); assert.equal(conversation, 'c'); assert.equal(receivedSignal, signal); calls.push(before);
    return before === undefined ? { messages: [message('03'), message('04')], nextBefore: '03' } :
      { messages: [message('01'), message('02')], nextBefore: null };
  }, 'p', 'c', '02', signal);
  assert.deepEqual(calls, [undefined, '03']);
  assert.equal(result.found, true);
  if (result.found) { assert.deepEqual(result.page.messages.map(item => item.id), ['01', '02', '03', '04']); assert.equal(result.page.nextBefore, null); }
});

test('navigation stops at end, rejects cross-conversation and cyclic pages', async () => {
  const signal = new AbortController().signal;
  const end = await loadConversationThroughMessage(async () => ({ messages: [message('01')], nextBefore: null }), 'p', 'c', 'missing', signal);
  assert.deepEqual(end, { found: false, reason: 'not-found', pages: 1 });
  const wrong = await loadConversationThroughMessage(async () => ({ messages: [message('01', 'other')], nextBefore: null }), 'p', 'c', '01', signal);
  assert.deepEqual(wrong, { found: false, reason: 'invalid-page', pages: 1 });
  const cycle = await loadConversationThroughMessage(async () => ({ messages: [message('01')], nextBefore: '01' }), 'p', 'c', 'missing', signal);
  assert.deepEqual(cycle, { found: false, reason: 'invalid-page', pages: 2 });
});

test('navigation limits work and stops immediately on cancellation', async () => {
  let count = 0;
  const controller = new AbortController();
  const limited = await loadConversationThroughMessage(async () => {
    const id = String(++count); return { messages: [message(id)], nextBefore: id };
  }, 'p', 'c', 'missing', controller.signal);
  assert.deepEqual(limited, { found: false, reason: 'limit', pages: MAX_MESSAGE_NAVIGATION_PAGES });
  assert.equal(count, MAX_MESSAGE_NAVIGATION_PAGES);
  controller.abort();
  await assert.rejects(loadConversationThroughMessage(async () => { throw new Error('must not fetch'); }, 'p', 'c', '01', controller.signal), { name: 'AbortError' });
  const during = new AbortController();
  await assert.rejects(loadConversationThroughMessage(async () => { during.abort(); return { messages: [message('01')], nextBefore: null }; },
    'p', 'c', '01', during.signal), { name: 'AbortError' });
});
