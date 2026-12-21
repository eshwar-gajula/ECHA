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
import { getBundledPlugin } from '../src/plugins.js';
import { Store } from '../src/storage.js';

// Uses a private database, loopback server and browser profile. No cloud services are called.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-plugin-ui-'));
let store: Store | undefined;
let app: ReturnType<typeof createApi> | undefined;
let server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
let stage = 'fixture';
try {
  store = new Store(join(directory, 'echa.db'));
  const project = store.createProject('Plugin directory smoke');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const localServer = server;
  if (!localServer.address()) await new Promise<void>((ok, fail) => { localServer.once('listening', ok); localServer.once('error', fail); });
  const address = localServer.address();
  assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  // The CDP helper denies writes by default. Permit only this fixture's plugin mutations.
  const prefix = `/v1/projects/${encodeURIComponent(project.id)}/plugins/`;
  const allowedWrites = new Set(['install', 'echa.sample.research-tools/enable', 'echa.sample.research-tools/disable',
    'echa.sample.research-tools/revoke', 'echa.sample.research-tools/uninstall', 'echa.sample.research-tools/update']);
  page = await createPage(browser.client, `${origin}/`, undefined, request => {
    if (request.method !== 'POST' || typeof request.url !== 'string') return false;
    const url = new URL(request.url);
    return url.origin === origin && !url.search && url.pathname.startsWith(prefix) && allowedWrites.has(url.pathname.slice(prefix.length));
  });
  const client = browser.client, session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) {
      if (await read<boolean>(expression)) return;
      await delay(100);
    }
    const state = await read(`({view: document.querySelector('.app-shell')?.dataset.primaryView,
      directory: !!document.querySelector('.plugin-directory'), alerts: [...document.querySelectorAll('[role=alert]')].map(x => x.textContent?.slice(0, 150))})`);
    throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(state)}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) return false; el.click(); return true; })()`), true, 'Control exists and is enabled');
  }
  async function button(label: string) {
    assert.equal(await read<boolean>(`(() => { const el = [...document.querySelectorAll('.plugin-directory button')].find(b => b.textContent.trim() === ${JSON.stringify(label)}); if (!el || el.disabled) return false; el.click(); return true; })()`), true, `Button ${label} exists and is enabled`);
  }
  stage = 'unlock';
  await until("!!document.querySelector('#api-token')", 'token input');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("!!document.querySelector('#workspace-apps')", 'apps navigation');
  await click('#workspace-apps');
  await until("!!document.querySelector('.plugin-directory input[type=search]')", 'plugin directory');
  stage = 'search and filters';
  await read("document.querySelector('.plugin-directory input[type=search]').focus()");
  await client.send('Input.insertText', { text: 'no-such-plugin' }, session);
  await until("document.querySelector('.plugin-directory').textContent.includes('No plugins match these filters')", 'empty search');
  await button('Clear filters');
  await until("document.querySelectorAll('.plugin-directory .app-card').length === 1", 'catalog entry');
  await read(`(() => { const s = document.querySelectorAll('.plugin-directory-filters select')[1]; s.value = 'skills'; s.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  await until("document.querySelector('.plugin-directory').textContent.includes('Matching Skills')", 'skills category');
  stage = 'install';
  await button('Install for this project');
  await until("[...document.querySelectorAll('.plugin-directory button')].some(b => b.textContent.includes('Review access and enable'))", 'installed plugin');
  await button('Review access and enable');
  await until("!!document.querySelector('.plugin-scope-confirmation input[type=checkbox]')", 'permission review');
  assert.equal(await read("document.querySelectorAll('.plugin-scope-confirmation input:checked').length"), 0);
  await click('.plugin-scope-confirmation input[type=checkbox]');
  await until("[...document.querySelectorAll('.plugin-scope-confirmation button')].some(b => b.textContent.includes('Enable with 1 selected permission'))", 'selected scope');
  await button('Enable with 1 selected permission');
  await until("[...document.querySelectorAll('.plugin-directory button')].some(b => b.textContent === 'Disable')", 'enabled plugin');
  const pluginId = 'echa.sample.research-tools';
  assert.equal(store.getProjectPlugin(project.id, pluginId)?.grantedPermissions.length, 1);
  stage = 'disable';
  await button('Disable');
  await until("[...document.querySelectorAll('.plugin-directory button')].some(b => b.textContent.includes('Review access and enable'))", 'disabled plugin');
  stage = 'revoke';
  // The native confirmation is explicitly accepted for this isolated fixture.
  await read("window.__smokeConfirmCount = 0; window.confirm = () => { window.__smokeConfirmCount++; return true; }");
  await button('Revoke access');
  await until("document.querySelector('.plugin-directory .app-status')?.textContent === 'revoked'", 'revoked plugin');
  assert.equal(await read('window.__smokeConfirmCount'), 1);
  assert.equal(store.getProjectPlugin(project.id, pluginId)?.status, 'revoked');
  stage = 'uninstall and audit';
  await button('Uninstall');
  await until("!!document.querySelector('.plugin-directory-confirm')", 'uninstall confirmation');
  await button('Confirm uninstall');
  await until("[...document.querySelectorAll('.plugin-directory button')].some(b => b.textContent === 'Install for this project')", 'uninstalled plugin');
  assert.equal(store.getProjectPlugin(project.id, pluginId), undefined);
  await read(`([...document.querySelectorAll('.plugin-directory summary')].find(x => x.textContent === 'Project activity history')).click()`);
  await until("!!document.querySelector('.plugin-directory-history') && document.querySelector('.plugin-directory-history').textContent.includes('Uninstalled')", 'audit history');
  const history = await read<string>("document.querySelector('.plugin-directory-history').textContent");
  for (const action of ['Installed', 'Enabled', 'Disabled', 'Access revoked', 'Uninstalled']) assert.ok(history.includes(action), `Audit includes ${action}`);
  stage = 'update older installation';
  const older = getBundledPlugin(pluginId, '1.0.0');
  assert.ok(older);
  store.installProjectPlugin(project.id, older);
  await click('.apps-workspace-header button');
  await until("[...document.querySelectorAll('.plugin-directory button')].some(b => b.textContent === 'Update to 1.1.0')", 'update available');
  await button('Update to 1.1.0');
  await until("document.querySelector('.plugin-directory .app-card-title').textContent.includes('1.1.0')", 'updated version');
  assert.deepEqual(store.getProjectPlugin(project.id, pluginId)?.grantedPermissions, []);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, search: true, filters: true,
    scopeReview: true, enable: true, disable: true, update: true, revoke: true, uninstall: true, audit: true }));
} catch (error) {
  failure = new Error(`Plugin directory smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error });
} finally {
  const cleanupErrors: unknown[] = [];
  try { page?.close(); } catch (error) { cleanupErrors.push(error); }
  try { await browser?.close(); } catch (error) { cleanupErrors.push(error); }
  try { app?.dispose(); } catch (error) { cleanupErrors.push(error); }
  if (server) {
    try {
      if ('closeAllConnections' in server) server.closeAllConnections();
      const localServer = server;
      await new Promise<void>((ok, fail) => localServer.close(error => error ? fail(error) : ok()));
    } catch (error) { cleanupErrors.push(error); }
  }
  try { store?.close(); } catch (error) { cleanupErrors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { cleanupErrors.push(error); }
  if (cleanupErrors.length) {
    if (failure) console.warn(`Isolated smoke cleanup reported ${cleanupErrors.length} error(s).`);
    else failure = new AggregateError(cleanupErrors, 'Isolated smoke cleanup failed.');
  }
}
if (failure) throw failure;
