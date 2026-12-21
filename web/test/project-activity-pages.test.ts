import assert from 'node:assert/strict';
import test from 'node:test';
import { projectActivityPages } from '../src/project-activity-pages.js';

const event = (sequence: number) => ({ sequence });

test('cached recent events cannot reveal a history page before it is requested', () => {
  const recent = [10, 9, 8, 7, 6].map(event);
  const first = [9, 8, 7].map(event);
  assert.deepEqual(projectActivityPages(recent, [{ events: first }]).map(item => item.sequence), [10, 9, 8, 7]);
  assert.deepEqual(projectActivityPages(recent, [{ events: first }, { events: [6, 5].map(event) }])
    .map(item => item.sequence), [10, 9, 8, 7, 6, 5]);
});

test('live updates remain visible and history deduplicates by sequence', () => {
  const canonical = { sequence: 4, source: 'history' };
  assert.deepEqual(projectActivityPages([{ sequence: 5, source: 'live' }, { sequence: 4, source: 'cache' }],
    [{ events: [canonical] }]), [{ sequence: 5, source: 'live' }, canonical]);
  assert.deepEqual(projectActivityPages([event(3), event(1)], []), [event(3), event(1)]);
});
