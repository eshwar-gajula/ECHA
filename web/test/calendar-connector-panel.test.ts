import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CalendarConnectorPanel, calendarEventTimeLabel } from '../src/ui/calendar-connector-panel.js';
import { createApi } from '../src/api.js';

test('calendar event labels preserve all-day dates and interpret exclusive ends', () => {
  const event = { id: 'one', title: 'Planning', start: '2027-01-15', end: '2027-01-16', allDay: true };
  assert.equal(calendarEventTimeLabel(event, 'en-US'), 'Jan 15, 2027 · All day');
  assert.equal(calendarEventTimeLabel({ ...event, end: '2027-01-18' }, 'en-US'), 'Jan 15, 2027 – Jan 17, 2027 · All day');
  assert.equal(calendarEventTimeLabel({ ...event, end: null }, 'en-US'), 'Jan 15, 2027 · All day');
  assert.equal(calendarEventTimeLabel({ ...event, start: 'invalid' }, 'en-US'), 'Date unavailable · All day');
});

test('timed events show both endpoints and tolerate unavailable dates', () => {
  const event = { id: 'two', title: 'Review', start: '2027-01-15T10:00:00Z', end: '2027-01-15T11:00:00Z', allDay: false };
  assert.match(calendarEventTimeLabel(event, 'en-US'), / – /u);
  assert.equal(calendarEventTimeLabel({ ...event, start: 'invalid' }), 'Time unavailable');
});

test('Calendar panel renders an accessible status without remote calls or credential inputs', () => {
  let calls = 0;
  const client = { calendarConnector: () => { calls++; throw new Error('unexpected'); } } as unknown as ReturnType<typeof createApi>;
  const html = renderToStaticMarkup(createElement(CalendarConnectorPanel, { projectId: 'project', client }));
  assert.match(html, /aria-labelledby="calendar-connector-title"/u);
  assert.match(html, /Google Calendar/u);
  assert.match(html, /Refresh calendar status/u);
  assert.doesNotMatch(html, /type="password"|Connect Google Calendar/u);
  assert.equal(calls, 0);
});

test('Calendar API scopes consent and event requests without accepting credentials', async () => {
  const original = globalThis.fetch;
  const calls: Array<{ path: string; options?: RequestInit }> = [];
  globalThis.fetch = async (input, options) => {
    calls.push({ path: String(input), options });
    return new Response('{}', { status: 200 });
  };
  try {
    const api = createApi('local-test-token'), signal = new AbortController().signal;
    await api.calendarConnector('project/id', signal);
    await api.connectCalendar('project/id', signal);
    await api.calendarEvents('project/id', 2, signal);
    await api.disconnectCalendar('project/id', signal);
    await api.revokeCalendarGrant('project/id', signal);
    assert.deepEqual(calls.map(call => call.path), [
      '/v1/projects/project%2Fid/connectors/google-calendar',
      '/v1/projects/project%2Fid/connectors/google-calendar/connect',
      '/v1/projects/project%2Fid/connectors/google-calendar/events?page=2',
      '/v1/projects/project%2Fid/connectors/google-calendar',
      '/v1/projects/project%2Fid/connectors/google-calendar/revoke'
    ]);
    assert.equal(calls[1]?.options?.body, '{}');
    assert.equal(calls[2]?.options?.signal, signal);
    assert.equal(calls[3]?.options?.method, 'DELETE');
    assert.equal(calls[4]?.options?.method, 'POST');
    assert.deepEqual(JSON.parse(String(calls[4]?.options?.body)), { confirmGrantRevocation: true });
  } finally { globalThis.fetch = original; }
});
