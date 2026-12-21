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

// A private database, server and browser profile keep this smoke independent of user data.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-search-ui-'));
let store: Store | undefined;
let app: ReturnType<typeof createApi> | undefined;
let server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
let stage = 'fixture';
try {
  store = new Store(join(directory, 'echa.db'));
  const project = store.createProject('Search smoke project');
  const conversation = store.createConversation(project.id, 'Older matching conversation');
  for (let i = 0; i < 15; i++) store.addMessage(project.id, conversation.id, 'user',
    `Earlier message ${i}: ` + 'Local history navigation fixture. '.repeat(8));
  await delay(10);
  const target = store.addMessage(project.id, conversation.id, 'user', 'UniqueSearchNeedle 9e3c appears in this older message.');
  // Ensure the target precedes all later records even on a coarse clock.
  await delay(10);
  for (let i = 0; i < 105; i++) store.addMessage(project.id, conversation.id, i % 2 ? 'assistant' : 'user',
    `Later message ${i}: ` + 'Local history navigation fixture. '.repeat(8));
  const other = store.createConversation(project.id, 'Initially selected conversation');
  store.addMessage(project.id, other.id, 'user', 'Unrelated conversation.');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const localServer = server;
  if (!localServer.address()) await new Promise<void>((ok, fail) => { localServer.once('listening', ok); localServer.once('error', fail); });
  const address = localServer.address();
  assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`);
  const client = browser.client, session = page.sessionId;
  assert.ok(client.supportsCommand('Emulation.setDeviceMetricsOverride'));
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) {
      if (await read<boolean>(expression)) return;
      await delay(100);
    }
    const state = await read(`({ input: document.querySelector('#conversation-message-query')?.value,
      search: document.querySelector('#conversation-message-query')?.closest('details')?.innerText.slice(0, 600),
      alerts: [...document.querySelectorAll('[role=alert]')].map(x => x.textContent?.slice(0, 150)),
      view: document.querySelector('.app-shell')?.dataset.primaryView })`);
    throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(state)}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const button = document.querySelector(${JSON.stringify(selector)}); if (!button) return false; button.click(); return true; })()`), true, 'Expected UI control exists');
  }
  stage = 'unlock';
  await until("!!document.querySelector('#api-token')", 'token input');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("!!document.querySelector('#workspace-chat')", 'workspace navigation');
  await click('#workspace-chat');
  await until("!!document.querySelector('#conversation-message-query')", 'search control');
  stage = 'search';
  await read("document.querySelector('#conversation-message-query').closest('details').querySelector('summary').click()");
  await until("document.querySelector('#conversation-message-query').closest('details').open", 'open search disclosure');
  await read("document.querySelector('#conversation-message-query').focus()");
  await until("document.activeElement?.id === 'conversation-message-query'", 'search input focus');
  await client.send('Input.insertText', { text: 'UniqueSearchNeedle 9e3c' }, session);
  await until("document.querySelector('#conversation-message-query').value === 'UniqueSearchNeedle 9e3c'", 'search input value');
  await click('form:has(#conversation-message-query) button[type=submit]');
  await until("!!document.querySelector('ul[aria-label=\"Message search matches\"] button')", 'search result');
  assert.equal(await read<number>("document.querySelectorAll('ul[aria-label=\"Message search matches\"] button').length"), 1);
  assert.equal(await read("document.querySelector('ul[aria-label=\"Message search matches\"] button').getAttribute('aria-label')"),
    'Open matching message in Older matching conversation');
  stage = 'navigate older match';
  await click('ul[aria-label="Message search matches"] button');
  const targetId = `conversation-message-${target.id}`;
  await until(`document.activeElement?.id === ${JSON.stringify(targetId)}`, 'focused older matching message');
  assert.equal(await read(`document.getElementById(${JSON.stringify(targetId)}).textContent.includes('UniqueSearchNeedle 9e3c')`), true);
  assert.equal(await read(`document.getElementById(${JSON.stringify(targetId)}).getAttribute('tabindex')`), '-1');
  const position = () => read<{ top: number; visible: boolean; height: number; client: number }>(`(() => {
    const viewport = document.querySelector('.messages'), target = document.getElementById(${JSON.stringify(targetId)});
    const rect = target.getBoundingClientRect(), bounds = viewport.getBoundingClientRect();
    return { top: viewport.scrollTop, visible: rect.top < bounds.bottom && rect.bottom > bounds.top,
      height: viewport.scrollHeight, client: viewport.clientHeight };
  })()`);
  const before = await position();
  assert.ok(before.visible && before.height > before.client && before.top > 0, `The older match is visible in a scrolled history: ${JSON.stringify(before)}`);
  await delay(500);
  const after = await position();
  assert.ok(after.visible && Math.abs(after.top - before.top) < 5, 'The viewport must remain on the selected match');
  assert.equal(await read(`document.activeElement?.id === ${JSON.stringify(targetId)}`), true);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    messages: 121, exactMessageFocused: true, viewportStable: true }));
} catch (error) {
  failure = new Error(`Conversation search smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error });
} finally {
  const cleanupErrors: unknown[] = [];
  try { page?.close(); } catch (error) { cleanupErrors.push(error); }
  try { await browser?.close(); } catch (error) { cleanupErrors.push(error); }
  try { app?.dispose(); } catch (error) { cleanupErrors.push(error); }
  if (server) {
    try {
      if ('closeAllConnections' in server) server.closeAllConnections();
      const localServer = server;
      await new Promise<void>((ok, fail) => localServer.close(error => error ? fail(error) : ok()));
    } catch (error) { cleanupErrors.push(error); }
  }
  try { store?.close(); } catch (error) { cleanupErrors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); }
  catch (error) { cleanupErrors.push(error); }
  if (cleanupErrors.length) {
    if (failure) console.warn(`Isolated smoke cleanup reported ${cleanupErrors.length} error(s).`);
    else failure = new AggregateError(cleanupErrors, 'Isolated smoke cleanup failed.');
  }
}
if (failure) throw failure;
