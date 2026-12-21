import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

// Uses a private database, loopback server and browser profile. No cloud services are called.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-plugin-import-'));
let store: Store | undefined;
let app: ReturnType<typeof createApi> | undefined;
let server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
let stage = 'fixture';
try {
  store = new Store(join(directory, 'echa.db'));
  const project = store.createProject('Plugin import smoke');
  const other = store.createProject('Separate project');
  const pluginId = 'echa.user.release-helper';
  const manifest = { id: pluginId, name: 'Release helper', version: '1.0.0', publisher: 'Test publisher',
    description: 'Review release notes using declared guidance.', permissions: ['skills.read'], configurationSchema: [], mcpTools: [],
    skills: [{ id: 'release-review', description: 'Review release notes', instructions: 'Review the release notes for clarity.' }], executionMode: 'declarative' };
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
  // Permit only the exact project mutations exercised by this isolated fixture.
  const prefix = `/v1/projects/${encodeURIComponent(project.id)}/plugins/`;
  const allowedWrites = new Set(['import/preview', 'import', `${pluginId}/enable`]);
  page = await createPage(browser.client, `${origin}/`, undefined, request => {
    if (request.method !== 'POST' || typeof request.url !== 'string') return false;
    const url = new URL(request.url);
    return url.origin === origin && !url.search && url.pathname.startsWith(prefix) && allowedWrites.has(url.pathname.slice(prefix.length));
  });
  const client = browser.client, session = page.sessionId;
  await client.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) {
      if (await read<boolean>(`Boolean(${expression})`)) return;
      await delay(100);
    }
    const state = await read(`({view: document.querySelector('.app-shell')?.dataset.primaryView,
      directory: !!document.querySelector('.plugin-directory'), importPanel: document.querySelector('[aria-labelledby=plugin-import-title]')?.textContent?.slice(0, 1200), alerts: [...document.querySelectorAll('[role=alert]')].map(x => x.textContent?.slice(0, 150))})`);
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
  await until(`Array.from(document.querySelector('#project-context-select')?.options ?? []).some(o => o.value === ${JSON.stringify(project.id)})`, 'project option');
  await read(`(() => { const el = document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(project.id)}); el.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  await click('#workspace-apps');
  await until("!!document.querySelector('#plugin-import-title')", 'import panel');
  async function importButton(label: string) {
    assert.equal(await read<boolean>(`(() => { const el = [...document.querySelectorAll('section[aria-labelledby=plugin-import-title] button')].find(b => b.textContent.trim() === ${JSON.stringify(label)}); if (!el || el.disabled) return false; el.click(); return true; })()`), true, `${label} is enabled`);
  }
  async function enterManifest(value: unknown) {
    await read("document.querySelector('section[aria-labelledby=plugin-import-title] textarea').focus()");
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65 }, session);
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65 }, session);
    await client.send('Input.insertText', { text: JSON.stringify(value) }, session);
  }
  stage = 'validate and review';
  await enterManifest(manifest);
  await importButton('Review manifest');
  await until("!!document.querySelector('[aria-label=\"Validated plugin review\"]')", 'manifest review');
  const review = await read<string>("document.querySelector('[aria-label=\"Validated plugin review\"]').textContent");
  assert.match(review, /skills.read/); assert.match(review, /Manifest SHA-256/);
  assert.equal(store.getProjectPlugin(project.id, pluginId), undefined);
  await importButton('Confirm installation');
  await until("document.querySelector('section[aria-labelledby=plugin-import-title] [role=status]')?.textContent.includes('saved with access disabled')", 'disabled installation');
  assert.equal(store.getProjectPlugin(project.id, pluginId)?.status, 'disabled');
  assert.deepEqual(store.getProjectPlugin(project.id, pluginId)?.grantedPermissions, []);
  assert.equal(store.getProjectPlugin(other.id, pluginId), undefined);
  stage = 'grant access';
  const cardButton = `Array.from(document.querySelectorAll('.plugin-directory .app-card')).find(c=>c.textContent.includes('Release helper'))?.querySelectorAll('button')`;
  async function clickCardButton(label: string) {
    assert.equal(await read<boolean>(`(() => { const el = [...(${cardButton} ?? [])].find(b => b.textContent.trim() === ${JSON.stringify(label)}); if (!el || el.disabled) return false; el.click(); return true; })()`), true, `${label} is enabled`);
  }
  await until("[...document.querySelectorAll('.plugin-directory .app-card')].some(c=>c.textContent.includes('Release helper'))", 'imported directory card');
  await clickCardButton('Review access and enable');
  await until("document.activeElement?.closest('.plugin-scope-confirmation')", 'permission heading focus');
  assert.equal(await read("document.querySelectorAll('.plugin-scope-confirmation input:checked').length"), 0);
  await click('.plugin-scope-confirmation input[type=checkbox]');
  await until("[...document.querySelectorAll('.plugin-scope-confirmation button')].some(b=>b.textContent.trim() === 'Enable with 1 selected permission')", 'selected permission');
  await click('.plugin-scope-confirmation button:not([disabled]):last-child');
  await until("[...document.querySelectorAll('.plugin-directory .app-card')].some(c=>c.textContent.includes('Release helper') && c.textContent.includes('Disable'))", 'enabled card');
  assert.deepEqual(store.getProjectPlugin(project.id, pluginId)?.grantedPermissions, ['skills.read']);
  stage = 'export portable manifest';
  await clickCardButton('Export manifest');
  const downloadPath = join(directory, `${pluginId}-1.0.0.json`);
  let exported: unknown;
  for (let i = 0; i < 200; i++) {
    try { exported = JSON.parse(await readFile(downloadPath, 'utf8')); break; } catch { await delay(100); }
  }
  assert.deepEqual(exported, manifest, 'Export contains only the portable manifest, without project grants or settings');
  stage = 'review and update';
  await enterManifest({ ...manifest, version: '1.1.0', description: 'Updated release guidance.' });
  await importButton('Review manifest');
  await until("document.querySelector('[aria-label=\"Validated plugin review\"]')?.textContent.includes('Installed version 1.0.0')", 'update review');
  assert.equal(store.getProjectPlugin(project.id, pluginId)?.version, '1.0.0');
  await importButton('Confirm update');
  await until("document.querySelector('section[aria-labelledby=plugin-import-title] [role=status]')?.textContent.includes('saved with access disabled')", 'updated disabled state');
  const updated = store.getProjectPlugin(project.id, pluginId);
  assert.equal(updated?.version, '1.1.0'); assert.equal(updated?.status, 'disabled');
  assert.deepEqual(updated?.grantedPermissions, []);
  assert.equal(store.getProjectPlugin(other.id, pluginId), undefined);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realApi: true,
    manifestReview: true, disabledInstall: true, explicitGrant: true, portableExport: true, updateResetsAccess: true, projectIsolation: true }));
} catch (error) {
  failure = new Error(`Plugin import smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error });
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
