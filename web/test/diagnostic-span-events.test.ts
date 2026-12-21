import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DiagnosticSpanEvents } from '../src/ui/diagnostic-span-events';
import type { DiagnosticSnapshot } from '../src/api';

type Event = DiagnosticSnapshot['events'][number];
const event = (traceId: string, spanId: string, parentSpanId?: string, second = 0): Event => ({
  traceId, spanId, ...(parentSpanId ? { parentSpanId } : {}), operation: 'task.run', outcome: 'ok', durationMs: 7,
  timestamp: `2026-12-18T10:00:0${second}.000Z`
});
const render = (events: Event[]) => renderToStaticMarkup(createElement(DiagnosticSpanEvents, {
  events, label: 'Task diagnostic events', showTrace: true
}));

test('span events show full identifiers and expose parent navigation in chronological order', () => {
  const parent = event('trace-a', '11111111-2222-4333-8444-555555555555');
  const child = event('trace-a', '66666666-2222-4333-8444-555555555555', parent.spanId, 1);
  const html = render([child, parent]);
  assert.match(html, /aria-label="Task diagnostic events"/u);
  assert.match(html, /11111111-2222-4333-8444-555555555555/u);
  assert.match(html, /aria-label="Go to parent span 11111111-2222-4333-8444-555555555555"/u);
  assert.match(html, /tabindex="-1"/u);
  assert.ok(html.indexOf(parent.spanId!) < html.indexOf(child.spanId!));
  assert.match(html, /Trace <code[^>]*>trace-a/u);
});

test('missing, cross-trace, duplicate and self parents cannot be navigated', () => {
  const html = render([event('a', 'parent'), event('b', 'child', 'parent', 1),
    event('a', 'duplicate', undefined, 2), event('a', 'duplicate', undefined, 3),
    event('a', 'child', 'duplicate', 4), event('a', 'self', 'self', 5)]);
  assert.match(html, /Parent not retained/u);
  assert.equal((html.match(/Parent cannot be uniquely identified/gu) ?? []).length, 2);
  assert.doesNotMatch(html, /Go to parent span/u);
});
