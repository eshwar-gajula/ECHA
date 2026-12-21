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
const directory = await mkdtemp(join(tmpdir(), 'echa-project-decisions-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Project decision search');
  for (let i = 0; i < 8; i++) {
    let task = store.createTask(project.id, `Decision search review ${i}`);
    task = store.transitionTask(project.id, task.id, task.revision, 'running');
    store.transitionTask(project.id, task.id, task.revision, 'verifying', 'Review search fixture evidence');
  }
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
    for (let i = 0; i < 300; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(await read(`({focus:document.activeElement?.id, search:document.querySelector('#project-decision-search')?.value, status:document.querySelector('#project-decision-search-status')?.textContent})`))}`);
  }
  async function click(selector: string) {
    await until(`document.querySelector(${JSON.stringify(selector)})`, selector);
    await read(`(() => {const e=document.querySelector(${JSON.stringify(selector)});e.focus();e.click();})()`);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button'); await click('#workspace-projects');
  await until("document.querySelector('#project-decision-search')", 'decision search');
  const panel = '[aria-labelledby="project-decisions-title"]';
  assert.equal(await read(`document.querySelectorAll(${JSON.stringify(panel + ' .project-content-row')}).length`), 6);
  await click(panel + ' .project-contents-action');
  await until(`document.querySelectorAll(${JSON.stringify(panel + ' .project-content-row')}).length === 8`, 'expanded decisions');
  await until(`document.activeElement === document.querySelectorAll(${JSON.stringify(panel + ' .project-content-row')})[6]`, 'new row focus');
  await read("document.querySelector('#project-decision-search').focus()");
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'D', code: 'KeyD', windowsVirtualKeyCode: 68 }, session);
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'D', code: 'KeyD', windowsVirtualKeyCode: 68 }, session);
  await read(`(() => {const e=document.querySelector('#project-decision-search');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'Decision search review 0');
    e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until(`document.querySelectorAll(${JSON.stringify(panel + ' .project-content-row')}).length === 1`, 'filtered decision');
  await click(panel + ' .project-workspace-search button');
  await until("document.activeElement === document.querySelector('#project-decision-search') && document.querySelector('#project-decision-search').value === ''", 'clear focus');
  await click(panel + ' .project-contents-action');
  await until(`document.querySelectorAll(${JSON.stringify(panel + ' .project-content-row')}).length === 8`, 'reopened decisions');
  await read(`(() => {const row=Array.from(document.querySelectorAll(${JSON.stringify(panel + ' .project-content-row')})).find(e=>e.textContent.includes('Decision search review 0')); if(row) row.click();})()`);
  await until("document.querySelector('#selected-task-title')?.textContent === 'Decision search review 0'", 'exact task navigation');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realGatewayAndSQLite: true,
    expanded: true, search: true, clearFocus: true, exactReviewNavigation: true }));
} finally {
  page?.close(); await browser?.close(); app?.dispose();
  if (server) { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server;
    await new Promise<void>(done => local.close(() => done())); }
  store?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
