import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { Store } from '../src/storage.js';

// Real production UI, authenticated API and SQLite, with no model provider.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-palette-lazy-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
const previousRoot = process.env.ECHA_WORKSPACE_ROOT;
try {
  store = new Store(join(directory, 'store.db'));
  const workspace = join(directory, 'workspace'); await mkdir(workspace);
  process.env.ECHA_WORKSPACE_ROOT = workspace;
  const project = store.createProject('Search project');
  const other = store.createProject('Private project');
  const task = store.createTask(project.id, 'Cobalt release review');
  const memory = store.createMemory(project.id, 'Cobalt deployment preference', 'user-note');
  store.createTask(other.id, 'Cobalt private task');
  store.createMemory(other.id, 'Cobalt private memory', 'user-note');
  const content = 'Cobalt release notes.\nVerify the release checklist.\n';
  await writeFile(join(workspace, 'release.md'), content);
  store.syncKnowledgeDocuments(project.id, workspace, [{ path: 'release.md', content,
    sha256: createHash('sha256').update(content).digest('hex'), bytes: Buffer.byteLength(content), modifiedAt: new Date().toISOString() }], null);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, undefined, resolve('web/dist'));
  const api = app;
  const mutations: string[] = [];
  const assets: string[] = [];
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/assets/')) assets.push(path);
    if (request.method !== 'GET') mutations.push(path);
    return api.fetch(request);
  } });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin + '/', undefined, () => false);
  const client = browser.client, session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string, attempts = 300) {
    for (let i = 0; i < attempts; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    const diagnostic = await read<string>("JSON.stringify({dialog:document.querySelector('dialog[open]')?.className,focus:document.activeElement?.outerHTML.slice(0,240),query:document.querySelector('#command-palette-search')?.value,results:document.querySelector('.workspace-search-results')?.textContent,alerts:[...document.querySelectorAll('[role=alert]')].map(x=>x.textContent)})");
    throw new Error(`Timed out waiting for ${label}: ${diagnostic}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return false;e.click();return true})()`), true);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session); await click('.unlock-card button');
  await until("document.querySelector('#project-context-select')", 'project selector');
  await until(`Array.from(document.querySelector('#project-context-select').options).some(o=>o.value===${JSON.stringify(project.id)})`, 'project option');
  await read(`(() => {const e=document.querySelector('#project-context-select');e.value=${JSON.stringify(project.id)};e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  await until(`document.querySelector('#project-context-select')?.value===${JSON.stringify(project.id)}`, 'selected project');
  const key = async (key: string, code: string, virtual: number, modifiers = 0) => {
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: virtual, modifiers }, session);
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: virtual, modifiers }, session);
  };
  assert.equal(assets.some(path => /workspace-search-/u.test(path)), false, 'Search chunk is deferred before opening');
  await read("document.querySelector('.command-palette-trigger').focus()");
  assert.equal(await read<boolean>("document.activeElement?.classList.contains('command-palette-trigger')"), true, 'Search trigger receives focus');
  await key('k', 'KeyK', 75, 2);
  await until("document.activeElement?.id === 'command-palette-search'", 'keyboard shortcut focus');
  await client.send('Input.insertText', { text: 'Cobalt' }, session);
  await until("document.querySelector('[aria-label=\"Matching files\"] button') && document.querySelector('[aria-label=\"Matching tasks\"] button') && document.querySelector('[aria-label=\"Matching memories\"] button')", 'search results');
  const results = await read<string>("document.querySelector('.workspace-search-results').textContent");
  assert.match(results, /release.md/); assert.match(results, /Cobalt release review/);
  assert.match(results, /Cobalt deployment preference/); assert.doesNotMatch(results, /Cobalt private/);
  assert.ok(assets.some(path => /workspace-search-/u.test(path)), 'Search chunk loaded');
  assert.equal(assets.some(path => /workspace-source-dialog-/u.test(path)), false, 'Preview chunk is deferred');
  await click('[aria-label="Matching files"] button');
  await until("document.querySelector('.workspace-source-dialog[open] pre')?.textContent.includes('Verify the release checklist.')", 'verified source preview');
  assert.ok(assets.some(path => /workspace-source-dialog-/u.test(path)), 'Preview chunk loaded');
  await until("document.activeElement?.textContent === 'Close preview'", 'preview close focus');
  assert.match(await read<string>("document.querySelector('.workspace-source-dialog h2').textContent"), /release.md/);
  await key('Escape', 'Escape', 27);
  await until("!document.querySelector('.workspace-source-dialog[open]') && document.activeElement?.classList.contains('command-palette-trigger')", 'restore opener focus', 30);
  assert.equal(store.getTask(project.id, task.id)?.state, 'queued'); assert.ok(store.getMemory(project.id, memory.id));
  assert.deepEqual(mutations, []);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realApi: true,
    keyboardShortcut: true, lazySearch: true, lazyPreview: true, verifiedSource: true, restoredFocus: true, projectIsolation: true, inference: false }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (typeof previousRoot !== 'undefined') process.env.ECHA_WORKSPACE_ROOT = previousRoot; else delete process.env.ECHA_WORKSPACE_ROOT;
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
