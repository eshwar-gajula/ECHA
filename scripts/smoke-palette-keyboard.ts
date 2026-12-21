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

// Exercise the actual production dialog with CDP keyboard input. No screenshots are written.
const executable = discoverBrowserExecutable(); assert.ok(executable);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-palette-keyboard-'));
const store = new Store(join(directory, 'echa.db'));
const project = store.createProject('Palette keyboard fixture');
store.createTask(project.id, 'Keyboard navigation fixture');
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
  async function key(key: string, code: string) {
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code }, session);
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code }, session);
  }
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, session);
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until("document.querySelector('.command-palette-trigger')", 'trigger');
  await until("document.querySelector('.command-palette-trigger').getBoundingClientRect().width > 0", 'desktop trigger visible');
  await read("(() => { const el = document.querySelector('.command-palette-trigger'); el.focus(); el.click(); })()");
  await until("document.activeElement?.id === 'command-palette-search'", 'search focus');
  assert.equal(await read("!!document.getElementById(document.activeElement.getAttribute('aria-describedby'))"), true);
  const activeIndex = () => read<number>("[...document.querySelectorAll('dialog.command-palette [data-palette-result]')].indexOf(document.activeElement)");
  const resultCount = await read<number>("document.querySelectorAll('dialog.command-palette [data-palette-result]').length");
  assert.ok(resultCount >= 3);
  await key('ArrowDown', 'ArrowDown'); assert.equal(await activeIndex(), 0);
  await key('End', 'End'); assert.equal(await activeIndex(), resultCount - 1);
  await key('ArrowDown', 'ArrowDown'); assert.equal(await read("document.activeElement?.id"), 'command-palette-search');
  await key('ArrowUp', 'ArrowUp'); assert.equal(await activeIndex(), resultCount - 1);
  await key('Home', 'Home'); assert.equal(await activeIndex(), 0);
  await key('ArrowUp', 'ArrowUp'); assert.equal(await read("document.activeElement?.id"), 'command-palette-search');
  await key('ArrowDown', 'ArrowDown');
  await key('Escape', 'Escape');
  await until("!document.querySelector('dialog.command-palette[open]')", 'dialog closed');
  const focus = await read<{ tag: string; className: string; matches: boolean; triggers: number }>(`({ tag: document.activeElement?.tagName, className: document.activeElement?.className, matches: document.activeElement === document.querySelector('.command-palette-trigger'), triggers: document.querySelectorAll('.command-palette-trigger').length })`);
  assert.equal(focus.matches, true, `Focus after Escape: ${JSON.stringify(focus)}`);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, resultCount,
    arrowCycle: true, homeEnd: true, accessibleHelp: true, escapeRestoresFocus: true }));
} finally {
  page?.close(); await browser?.close(); app.dispose();
  if ('closeAllConnections' in server) server.closeAllConnections();
  await new Promise<void>((ok, fail) => server.close(error => error ? fail(error) : ok()));
  store.close(); await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
