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

const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-theme-smoke-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db')); store.createProject('Theme fixture');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const s = server;
  if (!s.address()) await new Promise<void>((ok, fail) => { s.once('listening', ok); s.once('error', fail); });
  const address = s.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin, undefined, request => ['Fetch', 'XHR'].includes(String(request.resourceType)) && request.method === 'GET');
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) { if (await read<boolean>(expression)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until("!!document.querySelector('#workspace-settings')", 'settings navigation');
  await read("document.querySelector('#workspace-settings').click()");
  await until("!!document.querySelector('#theme-preference')", 'appearance settings');
  async function select(value: string) {
    await read(`(() => { const x = document.querySelector('#theme-preference'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(x,${JSON.stringify(value)}); x.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  }
  await select('dark');
  await until("document.documentElement.dataset.theme === 'dark' && localStorage.getItem('echa.theme') === 'dark'", 'dark persistence');
  assert.equal(await read("getComputedStyle(document.documentElement).colorScheme"), 'dark');
  await read("document.querySelector('#workspace-home').click()");
  await until("!!document.querySelector('.home-hero')", 'home');
  assert.notEqual(await read("getComputedStyle(document.querySelector('.home-hero')).backgroundColor"), 'rgb(255, 255, 255)');
  // Force the browser's focus-visible pseudo-state to inspect the rendered
  // indicator independently of the host window's keyboard focus state.
  await client.send('DOM.enable', {}, session);
  await client.send('CSS.enable', {}, session);
  const documentNode = await client.send('DOM.getDocument', {}, session) as { root: { nodeId: number } };
  const homeNode = await client.send('DOM.querySelector', { nodeId: documentNode.root.nodeId, selector: '#workspace-home' }, session) as { nodeId: number };
  assert.ok(homeNode.nodeId);
  await client.send('CSS.forcePseudoState', { nodeId: homeNode.nodeId, forcedPseudoClasses: ['focus-visible'] }, session);
  const focus = await read<{ color: string; width: string }>(`(() => {
    const button = document.querySelector('#workspace-home');
    const style = getComputedStyle(button);
    return { color: style.outlineColor, width: style.outlineWidth };
  })()`);
  assert.equal(focus.color, 'rgb(166, 205, 176)');
  assert.equal(focus.width, '3px');
  await client.send('CSS.forcePseudoState', { nodeId: homeNode.nodeId, forcedPseudoClasses: [] }, session);
  await client.send('Page.reload', {}, session);
  await until("document.documentElement.dataset.theme === 'dark' && !!document.querySelector('#api-token')", 'reload theme');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until("!!document.querySelector('#workspace-settings')", 'settings navigation after reload');
  await read("document.querySelector('#workspace-settings').click()");
  await until("document.querySelector('#theme-preference')?.value === 'dark'", 'saved selection');
  await select('light');
  await until("document.documentElement.dataset.theme === 'light' && localStorage.getItem('echa.theme') === 'light'", 'light selection');
  assert.equal(await read("getComputedStyle(document.documentElement).colorScheme"), 'light');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, darkAndLight: true, persistence: true, homeSurface: true, darkFocusIndicator: true }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) { if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`); else failure = new AggregateError(errors, 'Isolated cleanup failed'); }
}
if (failure) throw failure;
