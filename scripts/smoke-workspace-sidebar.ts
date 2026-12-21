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
const directory = await mkdtemp(join(tmpdir(), 'echa-sidebar-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  store = new Store(join(directory, 'store.db'));
  const first = store.createProject('Sidebar project A'), second = store.createProject('Sidebar project B');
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
    await read(`(() => {const e=document.querySelector(${JSON.stringify(selector)});e.focus();e.click();})()`);
  }
  async function enter() {
    const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
    await client.send('Input.dispatchKeyEvent', { ...key, type: 'keyDown' }, session);
    await client.send('Input.dispatchKeyEvent', { ...key, type: 'char', text: '\r' }, session);
    await client.send('Input.dispatchKeyEvent', { ...key, type: 'keyUp' }, session);
  }
  async function unlock() {
    await until("document.querySelector('#api-token')", 'unlock');
    await read("document.querySelector('#api-token').focus()");
    await client.send('Input.insertText', { text: token }, session);
    await click('.unlock-card button'); await until("document.querySelector('.app-shell.personal-mode')", 'personal workspace');
  }
  async function viewport(width: number, height: number) {
    await client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, session);
    await until(`innerWidth === ${width}`, 'viewport');
  }
  await viewport(1280, 900); await unlock();
  await until(`document.querySelector('#project-context-select option[value="${first.id}"]') && document.querySelector('#project-context-select option[value="${second.id}"]')`, 'projects');
  assert.equal(await read("document.querySelector('.sidebar-collapse-toggle').getAttribute('aria-label')"), 'Collapse workspace sidebar');
  await read("document.querySelector('.sidebar-collapse-toggle').focus()"); await enter();
  await until("document.querySelector('.app-shell.sidebar-collapsed')", 'collapsed sidebar');
  assert.equal(await read("document.querySelector('.sidebar-collapse-toggle').getAttribute('aria-expanded')"), 'false');
  assert.equal(await read("document.activeElement.getAttribute('aria-label')"), 'Expand workspace sidebar');
  assert.equal(await read("localStorage.getItem('echa.workspace.sidebar-collapsed')"), 'true');
  await until("document.querySelector('.sidebar').getBoundingClientRect().width <= 70", 'collapsed sidebar layout');
  const width = await read<number>("document.querySelector('.sidebar').getBoundingClientRect().width");
  assert.ok(width <= 70, `Collapsed sidebar width ${width}`);
  assert.equal(await read("document.querySelector('#workspace-activity').getAttribute('aria-label')"), 'Activity');
  assert.equal(await read("document.querySelector('.command-palette-trigger').getAttribute('aria-label')"), 'Search workspace');
  await click('.collapsed-project-switch');
  await until("document.activeElement?.id === 'project-context-select'", 'project selector focus');
  assert.equal(await read("document.querySelector('.sidebar-collapse-toggle').getAttribute('aria-expanded')"), 'true');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(second.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(second.id)}`, 'project switch');
  await click('.sidebar-collapse-toggle');
  await until("document.querySelector('.app-shell.sidebar-collapsed')", 'second collapse');
  assert.match(await read<string>("document.querySelector('.collapsed-project-switch').getAttribute('aria-label')"), /Sidebar project B/u);
  await click('#workspace-chat');
  await until("document.querySelector('.app-shell[data-primary-view=chat]')", 'chat workspace');
  await until("document.querySelector('.app-shell.sidebar-collapsed .chat-project-switch')", 'collapsed chat sidebar');
  assert.equal(await read("document.querySelector('.sidebar-collapse-toggle').getAttribute('aria-expanded')"), 'false');
  assert.equal(await read("getComputedStyle(document.querySelector('.sidebar-conversation-list')).display"), 'none');
  assert.match(await read<string>("document.querySelector('.chat-project-switch').getAttribute('aria-label')"), /Sidebar project B/u);
  const chatLayout = () => read<{ sidebar: number; main: number; inspector: number; inspectorRight: number }>(`(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const sidebar = rect('.sidebar'), main = rect('.main-panel'), inspector = rect('.inspector');
    return { sidebar: sidebar.width, main: main.width, inspector: inspector.width, inspectorRight: inspector.right };
  })()`);
  let layout = await chatLayout();
  assert.ok(layout.sidebar <= 70 && layout.main > 400 && layout.inspector >= 250 && layout.inspectorRight <= 1280,
    `Collapsed chat layout ${JSON.stringify(layout)}`);
  await click('.chat-project-switch');
  await until("document.activeElement?.id === 'workspace-search'", 'chat project search focus');
  assert.equal(await read("document.querySelector('.sidebar-collapse-toggle').getAttribute('aria-expanded')"), 'true');
  await read(`(() => {const b=[...document.querySelectorAll('.project-list button')].find(e=>e.textContent.includes('Sidebar project A'));b.focus();b.click();})()`);
  await until("document.querySelector('.project-list button[aria-current=page]')?.textContent.includes('Sidebar project A')", 'chat project switch');
  await read("document.querySelector('.sidebar-collapse-toggle').focus()"); await enter();
  await until("document.querySelector('.app-shell[data-primary-view=chat].sidebar-collapsed')", 'keyboard collapse in chat');
  await viewport(1024, 800);
  layout = await chatLayout();
  assert.ok(layout.sidebar <= 70 && layout.main > 350 && layout.inspector >= 250 && layout.inspectorRight <= 1024,
    `Compact chat layout ${JSON.stringify(layout)}`);
  await viewport(390, 844);
  assert.equal(await read("getComputedStyle(document.querySelector('.sidebar-collapse-toggle')).display"), 'none');
  await read("[...document.querySelectorAll('.mobile-nav button')].find(e=>e.textContent.includes('Chat')).click()");
  await until("document.querySelector('.main-panel.mobile-active')", 'mobile chat content');
  assert.ok(await read<number>('document.documentElement.scrollWidth') <= 390, 'Mobile chat does not overflow');
  await click('.mobile-nav button:first-child');
  await until("document.querySelector('.sidebar.mobile-active')", 'mobile chat navigation');
  assert.notEqual(await read("getComputedStyle(document.querySelector('.sidebar-conversation-list')).display"), 'none');
  await read("[...document.querySelectorAll('.project-list button')].find(e=>e.textContent.includes('Sidebar project B')).click()");
  await until("document.querySelector('.main-panel.mobile-active')", 'mobile project selection returns to chat');
  await click('.mobile-nav button:first-child'); await click('#workspace-settings');
  await until("document.querySelector('.settings-mode .inspector.mobile-active')", 'mobile settings inspector');
  assert.notEqual(await read("getComputedStyle(document.querySelector('.inspector')).display"), 'none');
  assert.ok(await read<number>('document.documentElement.scrollWidth') <= 390, 'Mobile inspector does not overflow');
  await viewport(1280, 900);
  await click('#workspace-home');
  await until("document.querySelector('.app-shell.personal-mode.sidebar-collapsed')", 'collapsed personal workspace restored');
  await client.send('Page.reload', { ignoreCache: true }, session);
  await until("document.querySelector('#api-token')", 'reload locked screen'); await unlock();
  await until("document.querySelector('.app-shell.sidebar-collapsed')", 'persisted collapsed preference');
  await viewport(390, 844);
  assert.equal(await read("getComputedStyle(document.querySelector('.sidebar-collapse-toggle')).display"), 'none');
  await click('.mobile-nav button:first-child');
  await until("document.querySelector('.sidebar.mobile-active')", 'mobile workspace navigation');
  assert.equal(await read("getComputedStyle(document.querySelector('.collapsed-project-switch')).display"), 'none');
  assert.notEqual(await read("getComputedStyle(document.querySelector('#project-context-select')).display"), 'none');
  assert.ok(await read<number>('document.documentElement.scrollWidth') <= 390, 'Mobile does not overflow');
  await viewport(1280, 900);
  await until("getComputedStyle(document.querySelector('.sidebar-collapse-toggle')).display !== 'none'", 'desktop controls');
  await click('.sidebar-collapse-toggle');
  await until("!document.querySelector('.app-shell.sidebar-collapsed')", 'desktop expansion');
  assert.equal(await read("localStorage.getItem('echa.workspace.sidebar-collapsed')"), 'false');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realGatewayAndSQLite: true,
    keyboardToggle: true, accessibleLabels: true, projectSwitch: true, chatCollapse: true, chatProjectSwitch: true,
    desktopInspectorLayout: true, mobileChatAndInspector: true, chatRoundTrip: true, reloadPersistence: true, mobileNavigation: true }));
} finally {
  page?.close(); await browser?.close(); app?.dispose();
  if (server) { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server;
    await new Promise<void>(done => local.close(() => done())); }
  store?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
