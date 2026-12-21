import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inboxDecisionTarget } from '../web/src/ui/inbox-focus.js';

test('pending decisions navigate in visible order without wrapping', () => {
  const ids = ['review', 'question', 'patch'];
  assert.equal(inboxDecisionTarget(ids, null, 'next'), 'review');
  assert.equal(inboxDecisionTarget(ids, null, 'previous'), null);
  assert.equal(inboxDecisionTarget(ids, 'review', 'previous'), null);
  assert.equal(inboxDecisionTarget(ids, 'review', 'next'), 'question');
  assert.equal(inboxDecisionTarget(ids, 'patch', 'previous'), 'question');
  assert.equal(inboxDecisionTarget(ids, 'patch', 'next'), null);
});

test('a removed or filtered decision cannot navigate to a stale item', () => {
  assert.equal(inboxDecisionTarget(['a', 'c'], 'b', 'next'), 'a');
  assert.equal(inboxDecisionTarget(['a', 'c'], 'b', 'previous'), null);
  assert.equal(inboxDecisionTarget([], 'b', 'next'), null);
});
