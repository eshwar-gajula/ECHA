import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AgentRunActivity } from '../src/api';
import { ActivitySpecialists, filterSpecialistRuns } from '../src/ui/activity-specialists';

function run(index: number, state: AgentRunActivity['state']): AgentRunActivity {
  return { assignmentId: `assignment-${index}`, parentTaskId: 'parent', childTaskId: `child-${index}`,
    parentTitle: 'Release review', objective: `Inspect component ${index}`, specialist: index % 2 ? 'testing' : 'ui-ux', state,
    createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', progress: null, currentStep: null,
    latestEventType: null, latestEventAt: null };
}
const runs = Array.from({ length: 15 }, (_, index) => run(index, index % 2 ? 'completed' : 'running'));

test('search combines role, parent and status with open and finished filters', () => {
  assert.equal(filterSpecialistRuns(runs, 'open', 'release UI and UX').length, 8);
  assert.deepEqual(filterSpecialistRuns(runs, 'finished', 'testing component 3').map(item => item.assignmentId), ['assignment-3', 'assignment-13']);
  assert.equal(filterSpecialistRuns(runs, 'all', 'missing').length, 0);
  assert.equal(runs.length, 15);
});

test('specialist activity exposes the loaded count and continuation without rendering every row', () => {
  const html = renderToStaticMarkup(createElement(ActivitySpecialists, { runs, events: [], tasks: [], truncated: true, loading: false, error: null, onLoadMore: () => {} }));
  assert.match(html, /Showing 12 of 15 matching loaded assignments/u);
  assert.match(html, /Show more specialist assignments/u);
  assert.match(html, /Search specialists/u);
  assert.match(html, /Search and filters apply to loaded assignments/u);
  assert.match(html, /Load older specialist assignments/u);
  assert.match(html, /aria-label="Open specialist task: Inspect component 0"/u);
  assert.doesNotMatch(html, /data-agent-assignment-id="assignment-12"/u);
});
