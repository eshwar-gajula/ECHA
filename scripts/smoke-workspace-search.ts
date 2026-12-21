import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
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
const directory = await mkdtemp(join(tmpdir(), 'echa-workspace-search-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Search project');
  const other = store.createProject('Private project');
  const task = store.createTask(project.id, 'Cobalt release review');
  const memory = store.createMemory(project.id, 'Cobalt deployment preference', 'user-note');
  store.createTask(other.id, 'Cobalt private task');
  store.createMemory(other.id, 'Cobalt private memory', 'user-note');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, undefined, resolve('web/dist'));
  const api = app;
  const mutations: string[] = [];
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => {
    if (request.method !== 'GET') mutations.push(new URL(request.url).pathname);
    return api.fetch(request);
  } });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin + '/', undefined, () => false);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    const diagnostic = await read<string>("JSON.stringify({dialog:document.querySelector('dialog[open]')?.className,query:document.querySelector('#command-palette-search')?.value,results:document.querySelector('.workspace-search-results')?.textContent,alerts:[...document.querySelectorAll('[role=alert]')].map(x=>x.textContent)})");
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
  await click('.command-palette-trigger');
  await until("document.querySelector('#command-palette-search')", 'search dialog');
  await read("document.querySelector('#command-palette-search').focus()");
  await client.send('Input.insertText', { text: 'Cobalt' }, session);
  await until("document.querySelector('[aria-label=\"Matching tasks\"] button') && document.querySelector('[aria-label=\"Matching memories\"] button')", 'task and memory results');
  const results = await read<string>("document.querySelector('.workspace-search-results').textContent");
  assert.match(results, /Cobalt release review/); assert.match(results, /Cobalt deployment preference/); assert.doesNotMatch(results, /Cobalt private/);
  await click('[aria-label="Matching tasks"] button');
  await until("document.querySelector('#workspace-tasks')?.getAttribute('aria-current')==='page'", 'task navigation');
  await until("document.body.textContent.includes('Cobalt release review')", 'selected task');
  await click('.command-palette-trigger');
  await until("document.querySelector('dialog[open] #command-palette-search')?.value===''", 'fresh search dialog');
  await read("document.querySelector('#command-palette-search').focus()");
  await client.send('Input.insertText', { text: 'Cobalt' }, session);
  await until("document.querySelector('[aria-label=\"Matching memories\"] button')", 'memory result');
  await click('[aria-label="Matching memories"] button');
  await until("document.activeElement?.classList.contains('memory-card')", 'focused memory');
  assert.match(await read<string>('document.activeElement.textContent'), /Cobalt deployment preference/);
  assert.equal(store.getTask(project.id, task.id)?.state, 'queued'); assert.ok(store.getMemory(project.id, memory.id));
  assert.deepEqual(mutations, []);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, projectIsolation: true,
    taskNavigation: true, memoryFocus: true, inference: false }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
