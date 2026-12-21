import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTaskCreationKeys } from '../src/task-creation-keys';

test('uncertain task creation retries reuse a key within the exact project and objective', () => {
  let sequence = 0;
  const keys = createTaskCreationKeys(() => `attempt-${++sequence}`);
  const first = keys.get('project-a', '  Analyze code  ');
  assert.equal(keys.get('project-a', 'Analyze code'), first);
  assert.notEqual(keys.get('project-b', 'Analyze code'), first);
  assert.notEqual(keys.get('project-a', 'Review code'), first);
  keys.confirmed('project-a', 'Analyze code', 'stale');
  assert.equal(keys.get('project-a', 'Analyze code'), first);
  keys.confirmed('project-a', 'Analyze code', first);
  assert.notEqual(keys.get('project-a', 'Analyze code'), first);
  const beforeDisconnect = keys.get('project-b', 'Analyze code');
  keys.clear();
  assert.notEqual(keys.get('project-b', 'Analyze code'), beforeDisconnect);
});

test('abandoned task attempt keys are bounded', () => {
  let sequence = 0;
  const keys = createTaskCreationKeys(() => `attempt-${++sequence}`);
  const first = keys.get('p', 'first');
  for (let i = 0; i < 128; i++) keys.get('p', `other ${i}`);
  assert.notEqual(keys.get('p', 'first'), first);
});
