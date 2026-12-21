import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { occurrenceLabel, PersonalAgentScheduleHistory } from '../src/ui/personal-agent-schedule-history.js';

test('history distinguishes DST gaps from overdue skips and promoted tasks', () => {
  assert.equal(occurrenceLabel({ state: 'skipped', dueAt: null }), 'Skipped nonexistent local time');
  assert.equal(occurrenceLabel({ state: 'skipped', dueAt: '2026-06-01T09:00:00Z' }), 'Skipped overdue occurrence');
  assert.equal(occurrenceLabel({ state: 'promoted', dueAt: '2026-06-01T09:00:00Z' }), 'Task created');
});

test('history is a lazy, scoped disclosure with its schedule time zone', () => {
  const client = new QueryClient();
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client, children:
    createElement(PersonalAgentScheduleHistory, { client: null, projectId: 'project', agentId: 'agent', scheduleId: 'schedule', timeZone: 'Asia/Kolkata' }) }));
  assert.match(html, /<summary>Occurrence history<\/summary>/u);
  assert.match(html, /Asia\/Kolkata/u);
  assert.doesNotMatch(html, /Recorded occurrences/u);
  client.clear();
});
