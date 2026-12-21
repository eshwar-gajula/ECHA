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
const directory = await mkdtemp(join(tmpdir(), 'echa-task-sort-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown, stage = 'fixture';
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Task sorting fixture');
  const zulu = store.createTask(project.id, 'Zulu review');
  const alpha = store.createTask(project.id, 'Alpha review');
  const middle = store.createTask(project.id, 'Middle review');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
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
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return false;e.click();return true})()`), true);
  }
  async function select(selector: string, value: string) {
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e)return false;Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('change',{bubbles:true}));return true})()`), true);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()"); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(project.id)})`, 'project option');
  await select('#project-context-select', project.id);
  await click('#workspace-tasks');
  stage = 'select task';
  const taskButton = (id: string) => `.tasks-list-item[data-task-id="${id}"]`;
  await until(`document.querySelector(${JSON.stringify(taskButton(zulu.id))})`, 'task list');
  await click(taskButton(zulu.id));
  await until("document.querySelector('#selected-task-title')?.textContent==='Zulu review'", 'selected task');
  stage = 'sort';
  const sortControl = 'select[aria-label="Sort tasks"], .tasks-filter select:has(option[value="updated-desc"])';
  await until(`document.querySelector(${JSON.stringify(sortControl)})`, 'sort control');
  assert.equal(await read("document.querySelector('.tasks-filter select:has(option[value=updated-desc])')?.closest('label')?.textContent.includes('Sort tasks')"), true);
  await select(sortControl, 'title');
  await until(`Array.from(document.querySelectorAll('.tasks-list-item')).map(e=>e.dataset.taskId).join(',')===${JSON.stringify([alpha.id, middle.id, zulu.id].join(','))}`, 'title order');
  assert.equal(await read("document.querySelector('#selected-task-title')?.textContent"), 'Zulu review');
  stage = 'ID search';
  await read("document.querySelector('#task-search').focus()");
  await client.send('Input.insertText', { text: alpha.id }, session);
  await until(`document.querySelectorAll('.tasks-list-item').length===1 && document.querySelector(${JSON.stringify(taskButton(alpha.id))})`, 'ID-filtered task');
  await until("document.querySelector('.tasks-selection-notice')", 'selected task outside filters notice');
  assert.equal(await read("document.querySelector('#selected-task-title')?.textContent"), 'Zulu review');
  assert.equal(await read("document.querySelector('.tasks-filter-summary')?.textContent"), 'Showing 1 of 3 tasks.');
  stage = 'restore selection';
  await click('.tasks-selection-notice button');
  await until("document.querySelectorAll('.tasks-list-item').length===3 && !document.querySelector('.tasks-selection-notice')", 'restored list');
  assert.equal(await read(`document.querySelector(${JSON.stringify(taskButton(zulu.id))})?.getAttribute('aria-current')`), 'true');
  assert.equal(store.getTask(project.id, zulu.id)?.state, 'queued');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realApi: true,
    labelledSort: true, titleOrder: true, idSearch: true, preservedSelection: true, restoreList: true, taskUnchanged: true }));
} catch (error) { failure = new Error(`Task list smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error }); }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
