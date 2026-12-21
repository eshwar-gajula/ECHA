import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProjectEventCursor } from '../src/project-event-cursor.js';

test('reconnect retains the last delivered sequence even when a newer history page exists', () => {
  const cursor = new ProjectEventCursor();
  assert.equal(cursor.initialized, false);
  cursor.seed([1, 5, 8]);
  assert.equal(cursor.after, 8);
  assert.equal(cursor.accept(10), true);
  // A refreshed recent page can omit events 11 through 49 after a long outage.
  cursor.seed([50, 51, 52]);
  assert.equal(cursor.after, 10);
  for (let sequence = 11; sequence <= 52; sequence++) assert.equal(cursor.accept(sequence), true);
  assert.equal(cursor.after, 52);
});

test('duplicate, out-of-order and invalid frames do not repeat UI effects', () => {
  const cursor = new ProjectEventCursor();
  cursor.seed([]);
  assert.equal(cursor.initialized, true);
  for (const sequence of [0, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) assert.equal(cursor.accept(sequence), false);
  assert.equal(cursor.accept(2), true);
  assert.equal(cursor.accept(2), false);
  assert.equal(cursor.accept(1), false);
  assert.equal(cursor.accept(3), true);
  assert.equal(cursor.accept(4, 'same-id'), true);
  assert.throws(() => cursor.accept(5, 'same-id'), /ECHA_PROJECT_EVENT_ID_CONFLICT/u);
  assert.equal(cursor.after, 4);
  assert.equal(cursor.accept(6, 'new-id'), true);
});
