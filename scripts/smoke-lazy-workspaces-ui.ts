import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

// Run against the production web/dist build. Uses a new database and browser profile.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-lazy-workspaces-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  store.createProject('Lazy workspace fixture');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const localServer = server;
  if (!localServer.address()) await new Promise<void>((ok, fail) => {
    localServer.once('listening', ok); localServer.once('error', fail);
  });
  const address = localServer.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin, undefined, request =>
    ['Fetch', 'XHR'].includes(String(request.resourceType)) && request.method === 'GET');
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let attempt = 0; attempt < 300; attempt++) {
      if (await read<boolean>(expression)) return;
      await delay(100);
    }
    throw new Error(`Timed out waiting for ${label}`);
  }
  const visible = (selector: string) => `(() => { const e = document.querySelector(${JSON.stringify(selector)}); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'; })()`;
  const resourceCount = (chunk: string) => `performance.getEntriesByType('resource').filter(e => new URL(e.name).pathname.split('/').pop().startsWith(${JSON.stringify(chunk + '-')}) && new URL(e.name).pathname.endsWith('.js')).length`;
  async function open(view: string, selector: string, chunk?: string) {
    await until(visible(`#workspace-${view}`), `${view} navigation`);
    await read(`document.querySelector(${JSON.stringify(`#workspace-${view}`)}).click()`);
    await until(`document.querySelector('.app-shell')?.dataset.primaryView === ${JSON.stringify(view)} && ${visible(selector)}`, `${view} content`);
    await until(`!Array.from(document.querySelectorAll('[role=status]')).some(e => e.textContent === 'Loading workspace…' && e.getClientRects().length)`, `${view} suspense completion`);
    if (chunk) {
      await until(`${resourceCount(chunk)} > 0`, `${chunk} resource`);
      assert.equal(await read<number>(resourceCount(chunk)), 1, `${chunk} should load once`);
    }
  }
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  await until(visible('#api-token'), 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until(visible('#home-title'), 'home');
  const chunks = ['projects-workspace', 'memory-workspace', 'apps-workspace', 'artifacts-workspace', 'developer-workspace', 'windows-uia-panel'];
  for (const chunk of chunks) assert.equal(await read<number>(resourceCount(chunk)), 0, `${chunk} loaded before navigation`);
  await open('projects', '#projects-workspace-title', 'projects-workspace');
  await open('memory', '#memory-workspace-title', 'memory-workspace');
  await open('apps', '#apps-workspace-title', 'apps-workspace');
  await open('artifacts', '#artifacts-heading', 'artifacts-workspace');
  await open('developer', '#developer-title', 'developer-workspace');
  await open('settings', '#theme-preference', 'windows-uia-panel');
  await until(visible('#windows-uia-heading'), 'Windows computer settings');
  await open('home', '#home-title');
  await open('projects', '#projects-workspace-title', 'projects-workspace');
  await open('home', '#home-title');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    initiallyDeferred: chunks, visited: ['home', 'projects', 'memory', 'apps', 'artifacts', 'developer', 'settings'],
    revisitedWithoutReload: 'projects', windowsSettingsVisible: true }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try {
    if ('closeAllConnections' in server) server.closeAllConnections();
    const localServer = server;
    await new Promise<void>((ok, fail) => localServer.close(error => error ? fail(error) : ok()));
  } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) {
    if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`);
    else failure = new AggregateError(errors, 'Isolated cleanup failed');
  }
}
if (failure) throw failure;
