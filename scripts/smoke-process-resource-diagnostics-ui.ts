import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { createPage, evaluate, launchIsolatedBrowser, terminateWindowsProfileProcesses } from '../src/cdp.js';
import { ModelRegistry } from '../src/models.js';
import { diagnosticSnapshotSchema } from '../src/privacy-contracts.js';
import { Store } from '../src/storage.js';

// Requires a fresh production web build. Uses no existing database, browser profile, or model service.
const executable = discoverBrowserExecutable(); assert.ok(executable);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-resource-diagnostics-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  store = new Store(join(directory, 'state.sqlite'));
  store.createProject('Resource diagnostics smoke');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  if (!server.address()) await new Promise<void>((ok, fail) => { server!.once('listening', ok); server!.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const endpoint = `${base}/v1/system/diagnostics`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  async function snapshot() {
    const response = await fetch(endpoint, { headers });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const body: unknown = await response.json();
    assert.ok(Value.Check(diagnosticSnapshotSchema, body), 'diagnostics snapshot must satisfy the public contract');
    return body as { enabled: boolean; events: unknown[]; processResources?: {
      elapsedMs: number; rssBytes: number; heapUsedBytes: number; eventLoopUtilization: number;
    } };
  }
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal((await fetch(endpoint, { method: 'PUT', headers, body: '{"enabled":"true"}' })).status, 400);
  const initial = await snapshot(); assert.equal(initial.enabled, false); assert.equal(initial.processResources, undefined);
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, base, undefined, request => {
    const url = new URL(request.url);
    return url.origin === base && !url.search && url.pathname === '/v1/system/diagnostics'
      && (request.method === 'PUT' || request.method === 'DELETE');
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 250; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out: ${label}`);
  }
  const button = (label: string) => `Array.from(document.querySelectorAll('button')).find(e => e.textContent.trim() === ${JSON.stringify(label)})`;
  const click = (label: string) => read(`${button(label)}?.click()`);
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until("document.querySelector('#workspace-settings')", 'settings navigation');
  await read("document.querySelector('#workspace-settings').click()");
  await until(button('Enable local collection'), 'diagnostics control');
  assert.equal(await read("Boolean(document.querySelector('#diagnostic-resources-heading'))"), false);
  await click('Enable local collection');
  await until("document.querySelector('#diagnostic-resources-heading')", 'resource measurements');
  const enabled = await snapshot(); assert.equal(enabled.enabled, true); assert.ok(enabled.processResources);
  assert.ok(enabled.processResources.rssBytes > 0 && enabled.processResources.heapUsedBytes > 0);
  assert.ok(enabled.processResources.eventLoopUtilization >= 0 && enabled.processResources.eventLoopUtilization <= 1);
  await click('Refresh diagnostics');
  await until(`${button('Refresh diagnostics')} && !${button('Refresh diagnostics')}.disabled`, 'refresh complete');
  // Exercise a real API operation without a configured model or external inference.
  const chat = await fetch(`${base}/v1/chat`, { method: 'POST', headers,
    body: JSON.stringify({ messages: [{ role: 'user', content: 'Synthetic diagnostics smoke' }], privacy: 'local-only' }) });
  assert.equal(chat.status, 503);
  await click('Refresh diagnostics');
  await until(`${button('Clear events')} && !${button('Clear events')}.disabled`, 'retained event visible');
  const beforeClear = await snapshot(); assert.ok(beforeClear.events.length > 0);
  await click('Clear events');
  await until("Array.from(document.querySelectorAll('[role=status]')).some(e => e.textContent.includes('Diagnostic events cleared.'))", 'clear notice');
  const cleared = await snapshot(); assert.equal(cleared.enabled, true); assert.equal(cleared.events.length, 0); assert.ok(cleared.processResources);
  await click('Disable collection');
  await until(button('Enable local collection'), 'disabled control');
  assert.equal(await read("Boolean(document.querySelector('#diagnostic-resources-heading'))"), false);
  const disabled = await snapshot(); assert.equal(disabled.enabled, false); assert.equal(disabled.processResources, undefined); assert.equal(disabled.events.length, 0);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    consentOffByDefault: true, enable: true, refresh: true, realProcessMeasurements: true, clear: true, disable: true,
    authenticatedNoStoreContract: true, invalidSettingRejected: true, modelInferenceTested: false }));
} finally {
  page?.close(); await browser?.close();
  // Windows sometimes retains a Chromium journal lock after the normal close.
  // Retry only the unique profile returned by this invocation.
  if (browser) {
    const profile = await realpath(browser.profileDir).catch(() => undefined);
    if (profile) {
      assert.equal(dirname(profile), await realpath(tmpdir()));
      assert.ok(basename(profile).startsWith('echa-cdp-'));
      await terminateWindowsProfileProcesses(profile, executable);
      for (let attempt = 0; ; attempt++) {
        try { await rm(profile, { recursive: true, force: true, maxRetries: 0 }); break; }
        catch (error) {
          if (attempt >= 60 || !['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
          await delay(500);
        }
      }
    }
  }
  await app?.dispose();
  if (server) { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server;
    await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); }
  store?.close();
  await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
