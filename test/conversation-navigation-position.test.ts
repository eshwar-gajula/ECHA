import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conversationNavigationTarget as target, parseConversationNavigationPosition as parse } from '../web/src/ui/conversation-navigation-position.js';

test('loaded message navigation handles boundaries and empty windows', () => {
  assert.equal(target(0, 0, 'first'), null);
  assert.equal(target(0, 3, 'previous'), null);
  assert.equal(target(2, 3, 'next'), null);
  assert.equal(target(1, 3, 'first'), 0);
  assert.equal(target(1, 3, 'last'), 2);
  assert.equal(target(1, 3, 'previous'), 0);
  assert.equal(target(1, 3, 'next'), 2);
  assert.equal(target(9, 3, 'next'), null);
});

test('message number accepts only bounded one-based integers', () => {
  assert.equal(parse(' 1 ', 50), 0); assert.equal(parse('50', 50), 49);
  for (const input of ['', '0', '51', '-1', '1.5', '1e1', 'Infinity', '9007199254740992']) assert.equal(parse(input, 50), null);
  assert.equal(parse('1', 0), null);
});
