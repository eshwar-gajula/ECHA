import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mayRecoverMemoryFocus, memoryFocusCandidates } from '../web/src/ui/memory-focus.js';

test('forget recovery prefers the next visible memory then preceding memories', () => {
  assert.deepEqual(memoryFocusCandidates(['a', 'b', 'c', 'd'], 'b'), ['c', 'd', 'a']);
  assert.deepEqual(memoryFocusCandidates(['a', 'b', 'c'], 'c'), ['b', 'a']);
  assert.deepEqual(memoryFocusCandidates(['a'], 'a'), []);
  assert.deepEqual(memoryFocusCandidates(['a'], 'missing'), []);
});

test('async recovery respects focus moved to an unrelated control', () => {
  const body = {} as Element, trigger = {} as Element, other = {} as Element;
  assert.equal(mayRecoverMemoryFocus(null, body, trigger), true);
  assert.equal(mayRecoverMemoryFocus(body, body, trigger), true);
  assert.equal(mayRecoverMemoryFocus(trigger, body, trigger), true);
  assert.equal(mayRecoverMemoryFocus(other, body, trigger), false);
});
