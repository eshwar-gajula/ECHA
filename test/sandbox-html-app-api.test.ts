import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi, EphemeralSandboxHtmlApps } from '../src/api.js';
import { Store } from '../src/storage.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';

const token = 'sandbox-html-app-test-token-00000000000000000000';

test('generated app URL requires API auth, is bounded, opaque, one-use, and sends restrictive document policy', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const html = '<main><button id="run">Run</button><script>document.querySelector("#run").dataset.ready="yes"</script></main>';
  try {
    assert.equal((await app.request('/v1/sandbox-apps', { method: 'POST', headers, body: JSON.stringify({ html }) })).status, 201);
    assert.equal((await app.request('/v1/sandbox-apps', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ html }) })).status, 401);
    for (const invalidBody of [
      '{',
      JSON.stringify({ html, token }),
      JSON.stringify({ html: '' }),
      JSON.stringify({ html: 'x'.repeat(20_001) })
    ]) {
      const invalid = await app.request('/v1/sandbox-apps', { method: 'POST', headers, body: invalidBody });
      assert.equal(invalid.status, 400, `Invalid generated app request should be rejected: ${invalidBody.slice(0, 80)}`);
    }
    const oversized = await app.request('/v1/sandbox-apps', { method: 'POST', headers, body: JSON.stringify({ html: 'x'.repeat(128_001) }) });
    assert.equal(oversized.status, 413);

    const created = await app.request('/v1/sandbox-apps', { method: 'POST', headers, body: JSON.stringify({ html }) });
    assert.equal(created.status, 201);
    assert.equal(created.headers.get('cache-control'), 'private, no-store');
    assert.equal(created.headers.get('referrer-policy'), 'no-referrer');
    const capability = await created.json() as { url: string; expiresAt: string };
    assert.match(capability.url, /^\/sandbox-apps\/[A-Za-z0-9_-]{43}$/);
    assert.ok(Date.parse(capability.expiresAt) > Date.now());
    assert.doesNotMatch(capability.url, /script|run|authorization|token=/i);

    const response = await app.request(capability.url);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
    const csp = response.headers.get('content-security-policy') ?? '';
    for (const directive of ["default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'", "connect-src 'none'",
      "frame-src 'none'", "child-src 'none'", "object-src 'none'", "form-action 'none'", "base-uri 'none'", "worker-src 'none'", 'sandbox allow-scripts', "frame-ancestors 'self'"]) {
      assert.ok(csp.includes(directive), `Sandbox document policy must include ${directive}`);
    }
    assert.doesNotMatch(csp, /allow-same-origin|allow-forms|allow-popups|allow-top-navigation|navigate-to|unsafe-eval/i);
    const document = await response.text();
    assert.match(document, /<meta name="referrer" content="no-referrer">/);
    assert.match(document, /<button id="run">Run<\/button>/);
    assert.match(document, /document\.querySelector/);
    assert.doesNotMatch(document, /test-token|Bearer|hostSecret|apiKey/);
    assert.equal((await app.request(capability.url)).status, 404, 'A consumed URL cannot be reopened or replayed.');
    assert.equal((await app.request('/sandbox-apps/not-a-capability')).status, 404);

    const openApi = generateGatewayOpenApi();
    assert.equal(openApi.paths['/v1/sandbox-apps']?.post?.operationId, 'createSandboxHtmlApp');
    assert.equal(openApi.paths['/sandbox-apps/{token}']?.get?.operationId, 'consumeSandboxHtmlApp');
    assert.deepEqual(openApi.paths['/sandbox-apps/{token}']?.get?.security, []);
  } finally {
    app.dispose();
    store.close();
  }
});

test('ephemeral generated app store enforces one-use, capacity and expiry without persistent storage', () => {
  let now = 50_000;
  const apps = new EphemeralSandboxHtmlApps(1, 100, () => now);
  try {
    const first = apps.create('<p>first</p>');
    assert.ok(first);
    assert.equal(apps.create('<p>over capacity</p>'), null);
    assert.equal(apps.consume(first.token), '<p>first</p>');
    assert.equal(apps.consume(first.token), null);
    const second = apps.create('<p>second</p>');
    assert.ok(second);
    now += 100;
    assert.equal(apps.consume(second.token), null, 'Expired generated source is removed without being served.');
    const third = apps.create('<p>third</p>');
    assert.ok(third, 'Expired entries release capacity.');
    apps.dispose();
    assert.equal(apps.consume(third.token), null, 'Disposal clears transient source from memory.');
  } finally {
    apps.dispose();
  }
});
