import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GoogleCalendarConnector } from '../src/google-calendar-connector.js';
import { createGoogleCalendarConnectorApi } from '../src/google-calendar-connector-api.js';
import { Store } from '../src/storage.js';

const env = () => ({ ECHA_GOOGLE_OAUTH_CLIENT_ID: 'client-id-123456',
  ECHA_GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret-123456', ECHA_GOOGLE_OAUTH_REFRESH_TOKEN: 'refresh-token-123456789' });
const token = 'access-token-123456789';
const json = (data: unknown, status = 200) => Response.json(data, { status });

test('OAuth refresh, scoped consent and explicit revocation preserve local disconnect semantics', async () => {
  const store = new Store(':memory:'), project = store.createProject('OAuth'), other = store.createProject('Other');
  let now = 1_800_000_000_000;
  const calls: string[] = [];
  const connector = new GoogleCalendarConnector(store, env(), async (input, options) => {
    const url = new URL(String(input)); calls.push(url.href);
    assert.equal(options?.redirect, 'error');
    if (url.href === 'https://oauth2.googleapis.com/token') {
      const body = options?.body as URLSearchParams;
      assert.equal(body.get('grant_type'), 'refresh_token');
      assert.equal(body.get('refresh_token'), env().ECHA_GOOGLE_OAUTH_REFRESH_TOKEN);
      return json({ access_token: token, expires_in: 60, token_type: 'Bearer',
        scope: 'https://www.googleapis.com/auth/calendar.events.readonly' });
    }
    if (url.href === 'https://oauth2.googleapis.com/revoke') {
      assert.equal((options?.body as URLSearchParams).get('token'), env().ECHA_GOOGLE_OAUTH_REFRESH_TOKEN);
      return new Response(null, { status: 200 });
    }
    assert.equal(new Headers(options?.headers).get('authorization'), `Bearer ${token}`);
    return json({ items: [] });
  }, () => now);
  const api = createGoogleCalendarConnectorApi(store, connector), base = `/v1/projects/${project.id}/connectors/google-calendar`;
  try {
    assert.equal((await api.app.request(base + '/connect', { method: 'POST', body: '{}' })).status, 200);
    assert.equal(connector.status(other.id).connected, false);
    now += 35_000;
    assert.equal((await api.app.request(base + '/events')).status, 200);
    assert.equal(calls.filter(x => x.endsWith('/token')).length, 2);
    assert.equal((await api.app.request(base, { method: 'DELETE' })).status, 200);
    assert.equal(calls.some(x => x.endsWith('/revoke')), false);
    await api.app.request(base + '/connect', { method: 'POST', body: '{}' });
    assert.equal((await api.app.request(base + '/revoke', { method: 'POST', body: '{}' })).status, 400);
    const response = await api.app.request(base + '/revoke', { method: 'POST', body: '{"confirmGrantRevocation":true}' });
    assert.deepEqual(await response.json(), { revoked: true });
    assert.equal(connector.status(project.id).connected, false);
    assert.equal(connector.status(project.id).configured, false);
    assert.equal(calls.filter(x => x.endsWith('/revoke')).length, 1);
  } finally { api.dispose(); store.close(); }
});

test('OAuth never calls Google for local-only projects or exposes rejected credentials', async () => {
  const store = new Store(':memory:'), project = store.createProject('Private');
  const policy = store.getProjectPrivacyPolicy(project.id)!;
  store.setProjectPrivacyPolicy(project.id, policy.revision, 'local-only');
  let calls = 0;
  const connector = new GoogleCalendarConnector(store, env(), async () => { calls++; return json({ error: 'private' }, 400); });
  try {
    const signal = new AbortController().signal;
    await assert.rejects(connector.connect(project.id, signal), /LOCAL_ONLY/u);
    await assert.rejects(connector.revoke(project.id, signal), /LOCAL_ONLY/u);
    assert.equal(calls, 0);
    store.setProjectPrivacyPolicy(project.id, policy.revision + 1, 'cloud-assisted');
    await assert.rejects(connector.connect(project.id, signal), /OAUTH_REJECTED/u);
    assert.equal(connector.status(project.id).connected, false);
    assert.equal(calls, 1);
  } finally { connector.dispose(); store.close(); }
});

test('OAuth rejects malformed, overscoped or expired token responses before calendar access', async () => {
  const store = new Store(':memory:'), project = store.createProject('OAuth');
  for (const response of [
    { access_token: token, expires_in: 0, token_type: 'Bearer' },
    { access_token: token, expires_in: 3600, token_type: 'Bearer', scope: 'unrelated' },
    { access_token: token, expires_in: 3600, token_type: 'Bearer', scope: 'https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar' },
    { access_token: 'bad', expires_in: 3600, token_type: 'Bearer' }
  ]) {
    let calls = 0;
    const connector = new GoogleCalendarConnector(store, env(), async () => { calls++; return json(response); });
    try {
      await assert.rejects(connector.connect(project.id, new AbortController().signal), /OAUTH_INVALID_RESPONSE/u);
      assert.equal(calls, 1);
    } finally { connector.dispose(); }
  }
  store.close();
});
