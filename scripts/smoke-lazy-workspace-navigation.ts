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
const directory = await mkdtemp(join(tmpdir(), 'echa-lazy-workspace-'));
const store = new Store(join(directory, 'echa.db'));
const project = store.createProject('Navigation fixture');
const task = store.createTask(project.id, 'Inspect workspace navigation');
const token = randomBytes(32).toString('hex');
const app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
const server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => app.fetch(request) });
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  if (!server.address()) await new Promise<void>((ok, fail) => { server.once('listening', ok); server.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, 'http://127.0.0.1:' + address.port + '/');
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error('Timed out: ' + label);
  }
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, session);
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until("document.querySelector('#workspace-activity')", 'navigation');
  await read("document.querySelector('#workspace-activity').click()");
  await until("document.querySelector('#activity-center-title')?.textContent === 'Your activity' && document.querySelector('.activity-current-work')", 'activity content');
  await read("document.querySelector('#workspace-tasks').click()");
  await until(`document.querySelector('[data-task-id="${task.id}"]')`, 'task list');
  await read(`document.querySelector('[data-task-id="${task.id}"]').click()`);
  await until(`document.querySelector('#selected-task-title')?.textContent === ${JSON.stringify(task.objective)}`, 'task detail');
  await read("document.querySelector('#workspace-inbox').click()");
  await until("document.querySelector('#activity-center-title')?.textContent === 'Your inbox' && document.querySelector('#inbox-list-title')", 'inbox content');
  await read("document.querySelector('#workspace-activity').click()");
  await until("document.querySelector('#activity-center-title')?.textContent === 'Your activity'", 'return to activity');
  assert.equal(await read("document.querySelector('#workspace-activity').getAttribute('aria-current')"), 'page');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    activity: true, taskListAndDetail: true, inbox: true, returnNavigation: true, inferenceTested: false }));
} finally {
  page?.close(); await browser?.close(); app.dispose();
  if ('closeAllConnections' in server) server.closeAllConnections();
  await new Promise<void>((ok, fail) => server.close(error => error ? fail(error) : ok()));
  store.close(); await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
