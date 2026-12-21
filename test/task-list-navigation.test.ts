import assert from 'node:assert/strict';
import { test } from 'node:test';
import { taskListFocusTarget } from '../web/src/ui/task-list-navigation.js';

test('task list navigation follows filtered order and stops at boundaries', () => {
  const ids = ['third', 'first', 'second'];
  assert.equal(taskListFocusTarget(ids, 'first', 'ArrowDown'), 'second');
  assert.equal(taskListFocusTarget(ids, 'first', 'ArrowUp'), 'third');
  assert.equal(taskListFocusTarget(ids, 'first', 'Home'), 'third');
  assert.equal(taskListFocusTarget(ids, 'first', 'End'), 'second');
  assert.equal(taskListFocusTarget(ids, 'third', 'ArrowUp'), 'third');
  assert.equal(taskListFocusTarget(ids, 'second', 'ArrowDown'), 'second');
});

test('unknown tasks and unrelated keys do not move focus', () => {
  assert.equal(taskListFocusTarget([], 'a', 'Home'), null);
  assert.equal(taskListFocusTarget(['a'], 'removed', 'End'), null);
  assert.equal(taskListFocusTarget(['a'], 'a', 'Enter'), null);
});
