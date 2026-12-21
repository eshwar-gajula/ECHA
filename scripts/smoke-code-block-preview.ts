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
const directory = await mkdtemp(join(tmpdir(), 'echa-code-preview-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Code preview fixture');
  const conversation = store.createConversation(project.id, 'Code preview conversation');
  const code = Array.from({ length: 50 }, (_, index) => `const value${index} = ${index};`).join('\n');
  store.addMessage(project.id, conversation.id, 'assistant', `\`\`\`ts\n${code}\n\`\`\``);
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
    await read(`document.querySelector(${JSON.stringify(selector)}).click()`);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button'); await click('#workspace-chat');
  const block = '.message-text [aria-label="ts code block"]';
  await until(`document.querySelector(${JSON.stringify(block)})`, 'code block');
  const content = `${block} pre`;
  assert.equal(await read(`${`document.querySelector(${JSON.stringify(content)})`}.textContent.includes('value49')`), false);
  assert.equal(await read(`document.querySelector(${JSON.stringify(content)}).getAttribute('role')`), 'region');
  assert.equal(await read(`document.querySelector(${JSON.stringify(content)}).tabIndex`), 0);
  await read(`document.querySelector(${JSON.stringify(block + ' button[aria-expanded]')}).focus()`);
  const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
  await client.send('Input.dispatchKeyEvent', { ...key, type: 'keyDown' }, session);
  await client.send('Input.dispatchKeyEvent', { ...key, type: 'char', text: '\r' }, session);
  await client.send('Input.dispatchKeyEvent', { ...key, type: 'keyUp' }, session);
  await until(`document.querySelector(${JSON.stringify(content)}).textContent.includes('value49')`, 'expanded complete code');
  await read(`(() => {navigator.clipboard.writeText=async text=>{window.__copiedCode=text;};document.querySelector(${JSON.stringify(block + ' button[aria-label="Copy ts code"]')}).click()})()`);
  await until(`document.querySelector(${JSON.stringify(block + ' [role=status]')})?.textContent.includes('Code copied')`, 'copy feedback');
  assert.equal(await read<string>('window.__copiedCode'), code + '\n');
  await click(block + ' button[aria-expanded]');
  await until(`!document.querySelector(${JSON.stringify(content)}).textContent.includes('value49')`, 'collapsed preview');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realGatewayAndSQLite: true,
    boundedPreview: true, keyboardExpansion: true, scrollRegion: true, fullCopy: true }));
} finally {
  page?.close(); await browser?.close(); app?.dispose();
  if (server) { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server;
    await new Promise<void>(done => local.close(() => done())); }
  store?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
