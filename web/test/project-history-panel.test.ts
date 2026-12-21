import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ProjectEvent } from '../src/api';
import { projectHistoryEvents } from '../src/ui/project-history-panel';

const event = (sequence: number, scopeId = 'alpha'): ProjectEvent => ({ version: 1, sequence, id: `event-${sequence}`,
  scopeId, correlationId: 'correlation', type: 'task.created', payload: {}, createdAt: '2026-12-01T00:00:00Z' });

test('project history merges pages in descending order and excludes other project events', () => {
  const first = [event(3), event(4)], second = [event(1), event(2), event(3), event(5, 'beta')];
  assert.deepEqual(projectHistoryEvents([{ events: first }, { events: second }], 'alpha').map(e => e.sequence), [4, 3, 2, 1]);
  assert.deepEqual(first.map(e => e.sequence), [3, 4]);
  assert.deepEqual(projectHistoryEvents([{ events: second }], 'beta').map(e => e.sequence), [5]);
});
