import assert from 'node:assert/strict';
import test from 'node:test';
import { anchoredScrollTop, FOLLOW_THRESHOLD_PX, isNearConversationEnd } from '../src/ui/conversation-viewport';

test('follow mode respects the end threshold and short conversations', () => {
  assert.equal(isNearConversationEnd(0, 100, 200), true);
  assert.equal(isNearConversationEnd(1000 - 200 - FOLLOW_THRESHOLD_PX, 1000, 200), true);
  assert.equal(isNearConversationEnd(1000 - 200 - FOLLOW_THRESHOLD_PX - 1, 1000, 200), false);
  assert.equal(isNearConversationEnd(800, 1000, 200), true);
});

test('history anchoring compensates for prepended content and browser scroll anchoring', () => {
  assert.equal(anchoredScrollTop(300, 20, 520), 800);
  assert.equal(anchoredScrollTop(800, 20, 20), 800);
  assert.equal(anchoredScrollTop(10, 100, 20), 0);
});
