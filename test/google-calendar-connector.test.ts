import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../src/storage.js';
import { GoogleCalendarConnector } from '../src/google-calendar-connector.js';
import { createGoogleCalendarConnectorApi } from '../src/google-calendar-connector-api.js';

const now = 1_800_000_000_000;
const env = () => ({ ECHA_GOOGLE_CALENDAR_ACCESS_TOKEN: 'test-access-token-123456789',
  ECHA_GOOGLE_CALENDAR_TOKEN_EXPIRES_AT: new Date(now + 3_600_000).toISOString() });
const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } });
const event = { id: 'abc_123', summary: 'Planning', start: { dateTime: '2027-01-15T10:00:00Z' },
  end: { dateTime: '2027-01-15T11:00:00Z' }, attendees: [{ email: 'private@example.invalid' }], description: 'private' };

test('Calendar requires consent, returns bounded primary event metadata and keeps pagination tokens server-side', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Project'), other = store.createProject('Other');
  const calls: URL[] = [];
  const connector = new GoogleCalendarConnector(store, env(), async (input, options) => {
    const url = new URL(String(input)); calls.push(url);
    assert.equal(url.origin, 'https://www.googleapis.com');
    assert.equal(url.pathname, '/calendar/v3/calendars/primary/events');
    assert.equal(options?.redirect, 'error');
    return url.searchParams.get('fields') === 'kind' ? json({ kind: 'calendar#events' }) :
      json({ items: [event], ...(url.searchParams.has('pageToken') ? {} : { nextPageToken: 'opaque-cursor' }) });
  }, () => now);
  const api = createGoogleCalendarConnectorApi(store, connector);
  const base = `/v1/projects/${project.id}/connectors/google-calendar`;
  try {
    assert.equal((await api.app.request(base + '/events')).status, 403);
    assert.equal(calls.length, 0);
    assert.equal((await api.app.request(base + '/connect', { method: 'POST', body: '{"token":"rejected"}' })).status, 400);
    const connected = await api.app.request(base + '/connect', { method: 'POST', body: '{}' });
    assert.equal(connected.status, 200);
    assert.equal((await api.app.request(`/v1/projects/${other.id}/connectors/google-calendar/events`)).status, 403);
    const first = await (await api.app.request(base + '/events')).json() as { events: unknown[]; nextPage: number; windowStart: string; windowEnd: string };
    assert.deepEqual(first.events, [{ id: 'abc_123', title: 'Planning', start: '2027-01-15T10:00:00Z', end: '2027-01-15T11:00:00Z', allDay: false }]);
    assert.equal(first.nextPage, 2);
    assert.equal(Date.parse(first.windowEnd) - Date.parse(first.windowStart), 7 * 86400_000);
    assert.doesNotMatch(JSON.stringify(first), /opaque-cursor|private@example|description/u);
    assert.equal((await api.app.request(base + '/events?page=2')).status, 200);
    assert.equal(calls[2]?.searchParams.get('pageToken'), 'opaque-cursor');
    assert.equal((await api.app.request(base + '/events?page=3')).status, 400);
    assert.equal((await api.app.request(base + '/events?page=1&page=2')).status, 400);
    assert.equal((await api.app.request(base, { method: 'DELETE' })).status, 200);
    assert.equal((await api.app.request(base + '/events')).status, 403);
  } finally { api.dispose(); store.close(); }
});

test('Calendar local-only, expiry and credential rotation invalidate access without network calls', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Project');
  const settings = env();
  let time = now, calls = 0;
  const connector = new GoogleCalendarConnector(store, settings, async () => { calls++; return json({ kind: 'calendar#events' }); }, () => time);
  const signal = new AbortController().signal;
  try {
    const policy = store.getProjectPrivacyPolicy(project.id)!;
    store.setProjectPrivacyPolicy(project.id, policy.revision, 'local-only');
    await assert.rejects(connector.connect(project.id, signal), /LOCAL_ONLY/u);
    await assert.rejects(connector.events(project.id, 1, signal), /LOCAL_ONLY/u);
    assert.equal(calls, 0);
    store.setProjectPrivacyPolicy(project.id, policy.revision + 1, 'cloud-assisted');
    await connector.connect(project.id, signal);
    settings.ECHA_GOOGLE_CALENDAR_ACCESS_TOKEN = 'different-access-token-123456789';
    assert.equal(connector.status(project.id).connected, false);
    await connector.connect(project.id, signal);
    time += 15 * 60_000;
    assert.equal(connector.status(project.id).connected, false);
    await assert.rejects(connector.events(project.id, 1, signal), /NOT_CONNECTED/u);
    time += 3600_000;
    await assert.rejects(connector.connect(project.id, signal), /NOT_CONFIGURED/u);
    assert.equal(calls, 2);
  } finally { connector.dispose(); store.close(); }
});

test('Calendar privacy restriction aborts in-flight reads and quota errors impose cooldown', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Project');
  let calls = 0, started: (() => void) | undefined;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const connector = new GoogleCalendarConnector(store, env(), async (input, options) => {
    calls++;
    if (new URL(String(input)).searchParams.get('fields') === 'kind') return json({ kind: 'calendar#events' });
    started?.();
    return new Promise((_resolve, reject) => options!.signal!.addEventListener('abort', () => reject(Error('private')), { once: true }));
  }, () => now);
  try {
    const signal = new AbortController().signal;
    await connector.connect(project.id, signal);
    const pending = connector.events(project.id, 1, signal);
    await ready;
    const policy = store.getProjectPrivacyPolicy(project.id)!;
    store.setProjectPrivacyPolicy(project.id, policy.revision, 'local-only');
    connector.enforceProjectPrivacy(project.id);
    await assert.rejects(pending, /DISCONNECTED/u);
    assert.equal(calls, 2);
  } finally { connector.dispose(); store.close(); }
  const second = new Store(':memory:');
  const p = second.createProject('Quota');
  let attempts = 0;
  const limited = new GoogleCalendarConnector(second, env(), async () => {
    attempts++; return json({ error: { errors: [{ reason: 'userRateLimitExceeded' }] } }, 403, { 'retry-after': '30' });
  }, () => now);
  try {
    await assert.rejects(limited.connect(p.id, new AbortController().signal), /RATE_LIMITED/u);
    await assert.rejects(limited.connect(p.id, new AbortController().signal), /RATE_LIMITED/u);
    assert.equal(attempts, 1);
    assert.equal(limited.status(p.id).retryAt, now + 30_000);
  } finally { limited.dispose(); second.close(); }
});
