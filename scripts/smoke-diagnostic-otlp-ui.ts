import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { BrowserDownloadVault } from '../src/browser-download.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { LocalDiagnostics } from '../src/local-diagnostics.js';
import { Store } from '../src/storage.js';

const executable = discoverBrowserExecutable(); assert.ok(executable);
const directory = await mkdtemp(join(tmpdir(), 'echa-otlp-ui-'));
const token = randomBytes(32).toString('hex');
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  store = new Store(join(directory, 'state.sqlite'));
  store.createProject('OTLP UI smoke');
  const diagnostics = new LocalDiagnostics();
  app = createApi(store, token, undefined, resolve(process.env.ECHA_OTLP_WEB_DIR ?? 'web/dist'),
    undefined, undefined, undefined, undefined, undefined, undefined, new BrowserDownloadVault(), diagnostics);
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  if (!server.address()) await new Promise<void>((ok, fail) => { server!.once('listening', ok); server!.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  assert.equal((await fetch(base + '/v1/system/diagnostics/otlp')).status, 401);
  assert.equal((await fetch(base + '/v1/system/diagnostics/otlp', { headers })).status, 404);
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, base, undefined, request => {
    const url = new URL(request.url);
    return url.origin === base && url.pathname === '/v1/system/diagnostics' && request.method === 'PUT';
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(work: () => Promise<boolean>, label: string) {
    for (let i = 0; i < 250; i++) { if (await work()) return; await delay(100); }
    throw new Error(`Timed out: ${label}`);
  }
  const button = (label: string) => `Array.from(document.querySelectorAll('button')).find(e => e.textContent.trim() === ${JSON.stringify(label)})`;
  await until(() => read<boolean>("!!document.querySelector('#api-token')"), 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until(() => read<boolean>("!!document.querySelector('#workspace-settings')"), 'settings');
  await read("document.querySelector('#workspace-settings').click()");
  await until(() => read<boolean>(`!!${button('Enable local collection')}`), 'diagnostics');
  await read(`${button('Enable local collection')}.click()`);
  await until(async () => diagnostics.isEnabled(), 'opt-in');
  await diagnostics.withTrace(() => diagnostics.span('task.run', async () => {
    await diagnostics.span('tool.execute', async () => 1);
  }));
  await read(`${button('Refresh diagnostics')}.click()`);
  await until(() => read<boolean>(`!!${button('Download OpenTelemetry JSON')} && !${button('Download OpenTelemetry JSON')}.disabled`), 'export ready');
  let filename = '', completed = false;
  const unsubscribe = client.onEvent(event => {
    if (event.method === 'Browser.downloadWillBegin') filename = String(event.params?.suggestedFilename ?? '');
    if (event.method === 'Browser.downloadProgress' && event.params?.state === 'completed') completed = true;
  });
  await client.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory, eventsEnabled: true });
  await read(`${button('Download OpenTelemetry JSON')}.click()`);
  await until(async () => completed, 'download');
  unsubscribe();
  assert.equal(filename, 'echa-diagnostics-otlp.json');
  const result = JSON.parse(await readFile(join(directory, filename), 'utf8'));
  const spans = result.resourceSpans[0].scopeSpans[0].spans;
  const parent = spans.find((span: { name: string }) => span.name === 'task.run');
  const child = spans.find((span: { name: string }) => span.name === 'tool.execute');
  assert.ok(parent && child); assert.equal(child.parentSpanId, parent.spanId); assert.equal(child.traceId, parent.traceId);
  assert.match(child.traceId, /^[0-9a-f]{32}$/u); assert.match(child.spanId, /^[0-9a-f]{16}$/u);
  assert.ok(BigInt(child.endTimeUnixNano) >= BigInt(child.startTimeUnixNano));
  assert.ok(!JSON.stringify(result).includes(token));
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    authenticated: true, optIn: true, download: filename, spans: spans.length, parentCorrelation: true, noToken: true }));
} finally {
  page?.close(); await browser?.close(); await app?.dispose();
  if (server) { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server;
    await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); }
  store?.close();
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
