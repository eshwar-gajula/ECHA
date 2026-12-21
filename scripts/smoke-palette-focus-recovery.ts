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
const directory = await mkdtemp(join(tmpdir(), 'echa-palette-focus-'));
const store = new Store(join(directory, 'echa.db'));
store.createProject('Palette focus fixture');
const token = randomBytes(32).toString('hex');
const app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
const server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => app.fetch(request) });
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  if (!server.address()) await new Promise<void>((ok, fail) => { server.once('listening', ok); server.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string) {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error('Timed out: ' + expression);
  }
  async function changeQuery(value: string) {
    // Simulate an update without moving focus away from the active result.
    await read(`(() => { const e = document.querySelector('#command-palette-search');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(value)});
      e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  }
  await until("document.querySelector('#api-token')");
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until("document.querySelector('.command-palette-trigger')");
  await read("document.querySelector('.command-palette-trigger').click()");
  await until("document.activeElement?.id === 'command-palette-search'");
  const result = "document.querySelector('dialog.command-palette [data-palette-result]')";
  await until(result);
  await read(`${result}.focus()`);
  assert.equal(await read(`document.activeElement === ${result}`), true);
  await changeQuery('no-such-action-unique-fixture');
  await until("!document.querySelector('dialog.command-palette [data-palette-result]')");
  await until("document.activeElement?.id === 'command-palette-search'");
  await changeQuery(''); await until(result);
  await read(`${result}.focus()`);
  const close = "document.querySelector('dialog.command-palette [aria-label=\"Close workspace search\"]')";
  await read(`${close}.focus()`);
  await changeQuery('no-such-action-unique-fixture');
  await until("!document.querySelector('dialog.command-palette [data-palette-result]')");
  assert.equal(await read(`document.activeElement === ${close}`), true, 'do not steal focus from another control');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    removedResultReturnsFocus: true, preservesMovedFocus: true }));
} finally {
  page?.close(); await browser?.close(); app.dispose();
  if ('closeAllConnections' in server) server.closeAllConnections();
  await new Promise<void>((ok, fail) => server.close(error => error ? fail(error) : ok()));
  store.close(); await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
