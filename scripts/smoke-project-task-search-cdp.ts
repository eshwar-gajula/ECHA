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

const executable = discoverBrowserExecutable(); assert.ok(executable);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-project-search-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const first = store.createProject('Research workspace'), second = store.createProject('Development workspace');
  for (let index = 1; index <= 8; index++) store.createTask(first.id, `Release review item-${index}`);
  store.createTask(second.id, 'Private other project task');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    const diagnostic = await read<unknown>(`({search:document.querySelector('#project-task-search')?.value, status:document.querySelector('#project-task-search-status')?.textContent, active:document.activeElement?.id})`);
    throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(diagnostic)}`);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until("document.querySelector('#workspace-projects')", 'projects navigation');
  await read("document.querySelector('#workspace-projects').click()");
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(first.id)})`, 'project options');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(first.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until("document.querySelector('#project-task-search')", 'project task search');
  await read("document.querySelector('#project-task-search').focus()");
  await client.send('Input.insertText', { text: 'item-1' }, session);
  await until("document.querySelector('#project-task-search-status')?.textContent.includes('Showing 1 of 1 matching tasks')", 'filtered tasks');
  assert.equal(await read("document.querySelector('[aria-label=\"Open task: Private other project task\"]') === null"), true);
  await read("document.querySelector('[aria-labelledby=project-recent-tasks-title] button').focus(); document.querySelector('[aria-labelledby=project-recent-tasks-title] button').click()");
  await until("document.activeElement?.id === 'project-task-search' && document.querySelector('#project-task-search-status')?.textContent.includes('Showing 6 of 8')", 'clear and focus');
  await read("Array.from(document.querySelectorAll('[aria-labelledby=project-recent-tasks-title] button')).find(e=>e.textContent.includes('Show more tasks')).click()");
  await until("document.activeElement?.getAttribute('aria-label')?.startsWith('Open task: Release review') && document.querySelector('#project-task-search-status')?.textContent.includes('Showing 8 of 8')", 'progressive reveal focus');
  await read("document.activeElement.click()");
  await until("document.querySelector('#selected-task-title')?.textContent.startsWith('Release review')", 'exact task navigation');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realApi: true,
    scopedTaskSearch: true, clearRestoresFocus: true, progressiveReveal: true, exactTaskNavigation: true }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try {
    if ('closeAllConnections' in server) server.closeAllConnections();
    const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok()));
  } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
