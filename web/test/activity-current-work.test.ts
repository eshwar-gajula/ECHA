import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivityCurrentWork, currentActivityWork } from '../src/ui/activity-current-work.js';
import type { ActivityEvent, ActivityTask } from '../src/ui/activity-center.js';

const task = (id: string, state: string): ActivityTask => ({ id, state, title: `Task ${id}`, updatedAt: '2026-12-19T10:00:00Z' });
const event = (sequence: number, taskId: string): ActivityEvent => ({ id: String(sequence), sequence,
  type: 'task.started', createdAt: '2026-12-19T10:00:00Z', payload: { taskId } });

test('current work orders execution and review above queued work and excludes finished tasks', () => {
  const tasks = [task('q', 'queued'), task('done', 'completed'), task('v', 'verifying'), task('r', 'running'), task('w', 'waiting')];
  const result = currentActivityWork(tasks, [event(4, 'r'), event(2, 'r'), event(7, 'done')]);
  assert.deepEqual(result.map(item => item.task.id), ['r', 'w', 'v', 'q']);
  assert.equal(result[0]?.label, 'Working');
  assert.ok(result[0]?.update);
  assert.equal(result[1]?.update, null);
});

test('current work ignores unlinked event payloads and displays bounded, accessible status', () => {
  const tasks = [task('a', 'running'), task('b', 'recovering'), task('c', 'waiting'), task('d', 'queued')];
  const events = [{ ...event(9, 'a'), type: 'unknown.event' }];
  assert.equal(currentActivityWork(tasks, events)[0]?.update, null);
  const html = renderToStaticMarkup(createElement(ActivityCurrentWork, { tasks, events, streamStatus: 'offline', onTaskSelect: () => {} }));
  assert.match(html, /Work overview/u);
  assert.doesNotMatch(html, /ECHA is working/u);
  assert.match(html, /Live updates are not connected/u);
  assert.match(html, /Showing 3 of 4/u);
  assert.match(html, /aria-label="Open task: Task a"/u);
  assert.doesNotMatch(html, /Task d/u);
});

test('empty and review-only work never claims an agent is running', () => {
  for (const tasks of [[], [task('v', 'verifying')]]) {
    const html = renderToStaticMarkup(createElement(ActivityCurrentWork, { tasks, events: [], streamStatus: 'connected' }));
    assert.match(html, /Work overview/u);
    assert.doesNotMatch(html, /ECHA is working/u);
  }
});

test('connected running work is clearly identified', () => {
  const html = renderToStaticMarkup(createElement(ActivityCurrentWork, { tasks: [task('r', 'running')], events: [], streamStatus: 'connected' }));
  assert.match(html, /ECHA is working/u);
  assert.match(html, /1 running/u);
});

test('loading and failed task queries do not present a false empty result', () => {
  for (const flags of [{ loading: true }, { error: true }]) {
    const html = renderToStaticMarkup(createElement(ActivityCurrentWork, { tasks: [], events: [], streamStatus: 'connected', ...flags }));
    assert.doesNotMatch(html, /No running|0 running/u);
    assert.match(html, /Loading current work|could not be refreshed/u);
  }
});

test('current work exposes a distinct task activity action when navigation is available', () => {
  const props = { tasks: [task('r', 'running')], events: [], streamStatus: 'connected' as const };
  const render = (onTaskActivity?: (id: string) => void) => renderToStaticMarkup(createElement(ActivityCurrentWork, { ...props, onTaskActivity }));
  assert.match(render(() => {}), /aria-label="View activity for Task r"/u);
  assert.doesNotMatch(render(), /View activity/u);
});
