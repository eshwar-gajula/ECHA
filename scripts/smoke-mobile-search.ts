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
const directory = await mkdtemp(join(tmpdir(), 'echa-mobile-search-'));
const store = new Store(join(directory, 'echa.db'));
const project = store.createProject('Mobile search fixture');
store.createTask(project.id, 'Review mobile search focus');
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
    for (let i = 0; i < 200; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error('Timed out: ' + label);
  }
  await client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, session);
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  const trigger = '.mobile-nav button[aria-label="Search workspace"]';
  await until(`document.querySelector(${JSON.stringify(trigger)})`, 'mobile search');
  assert.equal(await read(`document.querySelector(${JSON.stringify(trigger)}).getBoundingClientRect().width > 0`), true);
  await read(`(() => { const el = document.querySelector(${JSON.stringify(trigger)}); el.focus(); el.click(); })()`);
  await until("document.querySelector('dialog.command-palette[open]') && document.activeElement?.id === 'command-palette-search'", 'dialog focus');
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' }, session);
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' }, session);
  await until(`!document.querySelector('dialog.command-palette[open]') && document.activeElement === document.querySelector(${JSON.stringify(trigger)})`, 'focus restored');
  await read(`document.querySelector(${JSON.stringify(trigger)}).click()`);
  await until("document.querySelector('dialog.command-palette[open]')", 'reopen');
  await client.send('Input.insertText', { text: 'Open Tasks' }, session);
  await until("[...document.querySelectorAll('[data-palette-result]')].find(x => x.textContent.trim() === 'Open Tasks')", 'task action');
  await read("[...document.querySelectorAll('[data-palette-result]')].find(x => x.textContent.trim() === 'Open Tasks').click()");
  await until("document.querySelector('.app-shell')?.dataset.primaryView === 'tasks'", 'task navigation');
  await until("!document.querySelector('dialog.command-palette[open]')", 'dialog closed');
  await read(`document.querySelector(${JSON.stringify(trigger)}).click()`);
  await until("document.activeElement?.id === 'command-palette-search'", 'search focus for task');
  await client.send('Input.insertText', { text: 'Review mobile search focus' }, session);
  await until("[...document.querySelectorAll('[data-palette-result]')].find(x => x.textContent.includes('Review mobile search focus'))", 'matching task');
  await read("[...document.querySelectorAll('[data-palette-result]')].find(x => x.textContent.includes('Review mobile search focus')).click()");
  await until("document.activeElement?.id === 'selected-task-title' && document.activeElement.textContent.includes('Review mobile search focus')", 'exact task heading focus');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, viewport: '390x844',
    mobileTriggerVisible: true, searchFocused: true, escapeRestoresFocus: true, taskNavigation: true, exactTaskFocus: true }));
} finally {
  page?.close(); await browser?.close(); app.dispose();
  if ('closeAllConnections' in server) server.closeAllConnections();
  await new Promise<void>((ok, fail) => server.close(error => error ? fail(error) : ok()));
  store.close(); await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
