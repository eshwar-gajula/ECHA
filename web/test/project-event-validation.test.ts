import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOrderedProjectEventPage, isProjectEvent } from '../src/project-event-validation.js';

const event = (sequence: number) => ({ version: 1, id: `event-${sequence}`, sequence, scopeId: 'project',
  correlationId: 'task', type: 'task.created', payload: {}, createdAt: '2026-12-19T12:00:00Z' });

test('project event validation rejects missing metadata, other scopes and invalid dates', () => {
  assert.equal(isProjectEvent(event(1), 'project'), true);
  for (const invalid of [null, { ...event(1), scopeId: 'other' }, { ...event(1), correlationId: '' },
    { ...event(1), createdAt: 'invalid' }, { ...event(1), sequence: 0 }, { ...event(1), payload: undefined }]) {
    if (invalid && 'payload' in invalid && invalid.payload === undefined) delete (invalid as { payload?: unknown }).payload;
    assert.equal(isProjectEvent(invalid, 'project'), false);
  }
});

test('event pages require unique IDs and ascending sequences within their cursor and limit', () => {
  assert.equal(isOrderedProjectEventPage([event(1), event(3)], 'project', 2, 4), true);
  for (const page of [[event(3), event(1)], [event(1), event(1)], [event(1), { ...event(2), id: 'event-1' }],
    [event(4)], [event(1), event(2), event(3)]]) assert.equal(isOrderedProjectEventPage(page, 'project', 2, 4), false);
});
