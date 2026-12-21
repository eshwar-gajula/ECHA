import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, type Message } from '../src/api';
import { saveAssistantMessage } from '../src/assistant-message-save';

const message: Message = { id: 'm1', conversationId: 'c1', role: 'assistant', content: 'Answer', createdAt: '2026-01-01T00:00:00Z', citations: [] };
const expectedMessage = { conversationId: 'c1', content: 'Answer' };

test('uncertain assistant saves reuse the same key once without regenerating', async () => {
  for (const error of [new TypeError('network lost'), new ApiError(503, 'UNAVAILABLE')]) {
    const keys: string[] = [];
    const saved = await saveAssistantMessage(async key => {
      keys.push(key);
      if (keys.length === 1) throw error;
      return message;
    }, expectedMessage, 'stable-key');
    assert.equal(saved, message);
    assert.deepEqual(keys, ['stable-key', 'stable-key']);
  }
});

test('definitive failures and second uncertain failures propagate without further retries', async () => {
  for (const [error, expected] of [[new ApiError(409, 'CONFLICT'), 1], [new DOMException('Stopped', 'AbortError'), 1],
    [new TypeError('network lost'), 2]] as const) {
    let calls = 0;
    await assert.rejects(saveAssistantMessage(async () => { calls++; throw error; }, expectedMessage, 'stable-key'), value => value === error);
    assert.equal(calls, expected);
  }
});

test('an invalid successful response is reconciled using the same key', async () => {
  const keys: string[] = [];
  const result = await saveAssistantMessage(async key => {
    keys.push(key);
    return keys.length === 1 ? { ...message, conversationId: 'other' } : message;
  }, expectedMessage, 'stable-key');
  assert.equal(result, message);
  assert.deepEqual(keys, ['stable-key', 'stable-key']);
});
