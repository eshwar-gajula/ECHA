import assert from 'node:assert/strict';
import test from 'node:test';
import type { ActivityEvent } from '../src/ui/activity-center';
import { nextActivityAnnouncement } from '../src/ui/activity-announcements';

const event = (sequence: number): ActivityEvent => ({ id: `e${sequence}`, sequence, type: 'task.updated', createdAt: '2026-12-20T00:00:00Z' });

test('live announcements skip initial history, filtered events and older pages', () => {
  assert.deepEqual(nextActivityAnnouncement(null, [event(4)], [event(4)], true), { sequence: 4, event: null });
  const empty = nextActivityAnnouncement(null, [], [], true);
  assert.deepEqual(empty, { sequence: 0, event: null });
  assert.deepEqual(nextActivityAnnouncement(empty.sequence, [event(1)], [event(1)], true), { sequence: 1, event: event(1) });
  assert.deepEqual(nextActivityAnnouncement(4, [event(6), event(5)], [event(5)], true), { sequence: 6, event: event(5) });
  assert.deepEqual(nextActivityAnnouncement(6, [event(6), event(3)], [event(3)], true), { sequence: 6, event: null });
  assert.deepEqual(nextActivityAnnouncement(6, [event(7)], [], true), { sequence: 7, event: null });
});

test('paused, disconnected and other views advance the baseline without replaying updates', () => {
  const paused = nextActivityAnnouncement(4, [event(8)], [event(4)], false);
  assert.deepEqual(paused, { sequence: 8, event: null });
  assert.deepEqual(nextActivityAnnouncement(paused.sequence, [event(8)], [event(8)], true), { sequence: 8, event: null });
  assert.deepEqual(nextActivityAnnouncement(8, [event(10), event(9)], [event(9), event(10)], true), { sequence: 10, event: event(10) });
  assert.deepEqual(nextActivityAnnouncement(10, [], [], false), { sequence: 10, event: null });
});
