import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { calendarCallback, createCalendarAuthorization, exchangeCalendarCode } from '../src/google-calendar-oauth-setup.js';

test('authorization uses S256 and callback rejects wrong state before accepting a valid code', async () => {
  const callback = await calendarCallback();
  try {
    const auth = createCalendarAuthorization('client-id', callback.redirect);
    callback.setState(auth.state);
    assert.match(callback.redirect, /^http:\/\/127\.0\.0\.1:\d+\/oauth\/callback$/u);
    assert.equal(auth.url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(auth.url.searchParams.get('code_challenge'), createHash('sha256').update(auth.verifier).digest('base64url'));
    assert.equal(auth.url.searchParams.get('redirect_uri'), callback.redirect);
    const invalid = await fetch(callback.redirect + '?state=wrong&code=code');
    assert.equal(invalid.status, 400);
    const valid = await fetch(callback.redirect + '?' + new URLSearchParams({ state: auth.state, code: 'fixture-code' }));
    assert.equal(valid.status, 200);
    assert.equal(await callback.result, 'fixture-code');
  } finally { callback.close(); }
});

test('code exchange sends verifier only to Google and rejects missing or broad grants', async () => {
  const input = { clientId: 'client', clientSecret: 'secret', code: 'code', verifier: 'verifier', redirect: 'http://127.0.0.1:1234/oauth/callback' };
  const fetcher = (async (url, options) => {
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    assert.equal(options?.redirect, 'error');
    const body = options?.body as URLSearchParams;
    assert.equal(body.get('code_verifier'), input.verifier);
    assert.equal(body.get('redirect_uri'), input.redirect);
    assert.equal(body.get('grant_type'), 'authorization_code');
    return Response.json({ refresh_token: 'fixture-refresh-token-123456', scope: 'https://www.googleapis.com/auth/calendar.events.readonly' });
  }) as typeof fetch;
  assert.equal(await exchangeCalendarCode(input, fetcher), 'fixture-refresh-token-123456');
  for (const value of [{}, { refresh_token: 'fixture-refresh-token-123456', scope: 'broader' }]) {
    await assert.rejects(exchangeCalendarCode(input, (async () => Response.json(value)) as typeof fetch), /EXCHANGE_FAILED/u);
  }
});

test('callback denial terminates the flow without returning provider details', async () => {
  const callback = await calendarCallback();
  try {
    callback.setState('fixture-state');
    const response = await fetch(callback.redirect + '?state=fixture-state&error=access_denied');
    assert.equal(response.status, 400);
    await assert.rejects(callback.result, /OAUTH_DENIED/u);
  } finally { callback.close(); }
});
