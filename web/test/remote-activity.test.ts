import assert from 'node:assert/strict';
import test from 'node:test';
import { activityEventDescription, activityEventLabel } from '../src/ui/activity-events';
import { activityCategory } from '../src/ui/activity-filters';

test('remote work has accessible activity labels without exposing event payloads', () => {
  const event = { id: 'event', sequence: 1, type: 'remote.review', createdAt: '', payload: { input: 'private text' } };
  assert.equal(activityCategory(event.type), 'remote');
  assert.equal(activityEventLabel(event.type, event.payload), 'Remote job needs review');
  assert.equal(activityEventDescription(event, []), 'A remote job needs review');
});
