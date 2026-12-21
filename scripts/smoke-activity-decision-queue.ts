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
const directory = await mkdtemp(join(tmpdir(), 'echa-decisions-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Decision queue fixture');
  const tasks = Array.from({ length: 7 }, (_, index) => {
    let task = store!.createTask(project.id, `Review queue item ${index}`);
    task = store!.transitionTask(project.id, task.id, task.revision, 'running');
    return store!.transitionTask(project.id, task.id, task.revision, 'verifying', 'Review queue fixture evidence');
  });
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
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    await until(`document.querySelector(${JSON.stringify(selector)})`, selector);
    await read(`(() => {const e=document.querySelector(${JSON.stringify(selector)}); e.focus(); e.click();})()`);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await click('#workspace-activity');
  await until("document.querySelector('.activity-decisions button[aria-expanded=false]')", 'collapsed decision queue');
  const cards = '.activity-decisions .activity-inbox-card';
  assert.equal(await read<number>(`document.querySelectorAll(${JSON.stringify(cards)}).length`), 5);
  assert.equal(await read<string>("document.querySelector('.activity-decisions button[aria-expanded=false]').textContent"), 'Show all 7 decisions');
  await read("document.querySelector('.activity-decisions button[aria-expanded=false]').focus()");
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
  await client.send('Input.dispatchKeyEvent', { ...enter, type: 'keyDown' }, session);
  await client.send('Input.dispatchKeyEvent', { ...enter, type: 'char', text: '\r' }, session);
  await client.send('Input.dispatchKeyEvent', { ...enter, type: 'keyUp' }, session);
  await until(`document.querySelectorAll(${JSON.stringify(cards)}).length === 7`, 'expanded queue');
  await until(`document.activeElement === document.querySelectorAll('.activity-decisions h3')[5]`, 'first newly revealed heading focus');
  const hiddenTitle = await read<string>('document.activeElement.textContent');
  assert.ok(tasks.some(task => task.objective === hiddenTitle));
  await click('.activity-decisions button[aria-expanded=true]');
  await until("document.activeElement === document.querySelector('.activity-decisions button[aria-expanded=false]')", 'collapse focus');
  assert.equal(await read<number>(`document.querySelectorAll(${JSON.stringify(cards)}).length`), 5);
  await click('.activity-decisions button[aria-expanded=false]');
  await until(`document.querySelectorAll(${JSON.stringify(cards)}).length === 7`, 'reopened queue');
  await read(`(() => {const heading=document.querySelectorAll('.activity-decisions h3')[5]; heading.closest('li').querySelector('button').click();})()`);
  await until("document.querySelector('#selected-task-title')?.textContent === " + JSON.stringify(hiddenTitle), 'exact review task');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realSQLite: true,
    queueSize: 7, initiallyVisible: 5, keyboardExpansion: true, focusRestored: true, exactReviewNavigation: true }));
} finally {
  page?.close(); await browser?.close(); app?.dispose();
  if (server) { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server;
    await new Promise<void>(done => local.close(() => done())); }
  store?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
