import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Message } from '../src/api';
import { appendedMessage, conversationAnnouncement } from '../src/ui/conversation-announcements';

const message = (id: string): Message => ({ id, conversationId: 'chat', role: 'assistant', content: id, createdAt: '2026-01-01T00:00:00Z', citations: [] });
test('announcements ignore initial history, prepends and unrelated windows', () => {
  assert.equal(appendedMessage(null, [message('b')]), null);
  assert.equal(appendedMessage('b', [message('a'), message('b')]), null);
  assert.equal(appendedMessage('b', [message('c')]), null);
  assert.equal(appendedMessage('b', [message('a'), message('b'), message('c')])?.id, 'c');
});

test('loading newer history and switching conversations do not announce saved turns', () => {
  const prior = { scope: 'a', id: 'b', viewingHistory: false };
  const messages = [message('b'), message('c')];
  assert.equal(conversationAnnouncement(prior, { ...prior, id: 'c', viewingHistory: true }, messages), null);
  assert.equal(conversationAnnouncement({ ...prior, viewingHistory: true }, { ...prior, id: 'c' }, messages), null);
  assert.equal(conversationAnnouncement(prior, { ...prior, scope: 'other', id: 'c' }, messages), null);
  assert.equal(conversationAnnouncement(prior, { ...prior, id: 'c' }, messages)?.id, 'c');
});
