import assert from 'node:assert/strict';
import test from 'node:test';
import { conversationRange } from '../src/ui/virtual-conversation-list';

test('conversation range keeps focused, edited and pending navigation rows mounted', () => {
  const range = { startIndex: 30, endIndex: 35, overscan: 2, count: 100 };
  assert.deepEqual(conversationRange(range, [0, 32, 90, -1, 100]), [0, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 90]);
});

test('conversation range clamps overscan and removes duplicate pinned indexes', () => {
  assert.deepEqual(conversationRange({ startIndex: 0, endIndex: 2, overscan: 4, count: 4 }, [0, 0, 3]), [0, 1, 2, 3]);
});
