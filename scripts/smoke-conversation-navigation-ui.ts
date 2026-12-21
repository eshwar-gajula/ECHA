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
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-conversation-navigation-'));
process.env.ECHA_WORKSPACE_ROOT = directory;
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown, stage = 'fixture';
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Virtual history fixture');
  const conversation = store.createConversation(project.id, 'Large saved conversation');
  const targetId = 'virtual-message-00030', latestId = 'virtual-message-02199';
  // Insert realistic ordered rows in one transaction. SQLite search triggers remain active.
  const insert = store.db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?)');
  store.db.exec('BEGIN IMMEDIATE');
  try {
    for (let i = 0; i < 2200; i++) {
      const id = 'virtual-message-' + String(i).padStart(5, '0');
      const content = i === 30 ? 'AncientVirtualNeedle unique history target.' : `Saved message ${i}. ` + 'Variable height history content. '.repeat(i % 4 + 1);
      insert.run(id, conversation.id, i % 2 ? 'assistant' : 'user', content, null, new Date(Date.UTC(2020, 0, 1) + i * 1000).toISOString());
    }
    store.db.exec('COMMIT');
  } catch (error) { store.db.exec('ROLLBACK'); throw error; }
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), process.env.ECHA_SMOKE_WEB_DIR ?? resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const s = server;
  if (!s.address()) await new Promise<void>((ok, fail) => { s.once('listening', ok); s.once('error', fail); });
  const address = s.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    const state = await read(`({ mounted: document.querySelectorAll('.virtual-conversation-list article').length,
      rows: [...document.querySelectorAll('.virtual-conversation-list article')].map(x=>x.id).slice(0,16),
      scroll: (()=>{const x=document.querySelector('.messages');return [x?.scrollTop,x?.scrollHeight,x?.clientHeight]})(),
      count: document.querySelector('.virtual-conversation-list [aria-setsize]')?.getAttribute('aria-setsize'),
      active: document.activeElement?.id, alerts: [...document.querySelectorAll('[role=alert]')].map(x => x.textContent?.slice(0,100)) })`);
    throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(state)}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const x=document.querySelector(${JSON.stringify(selector)}); if(!x) return false; x.focus(); x.click(); return true; })()`), true);
  }
  const article = (id: string) => `#conversation-message-${id}`;
  const mounted = () => read<number>("document.querySelectorAll('.virtual-conversation-list article').length");
  stage = 'unlock';
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("document.querySelector('#workspace-chat')", 'navigation');
  await click('#workspace-chat');
  // Select the saved conversation when the default landing screen has no chat selected.
  await until("document.querySelector('.project-list .nav-item')", 'project');
  await read("document.querySelector('.project-list .nav-item').click()");
  await until(`document.querySelector(${JSON.stringify(article(latestId))})`, 'latest message');
  assert.ok(await mounted() < 30, 'Only viewport rows should be mounted');
  assert.equal(await read("document.querySelector('.virtual-conversation-list')?.getAttribute('aria-live')"), 'off');
  stage = 'older page';
  await click('[data-history-older]');
  await until("document.querySelector('.virtual-conversation-list [aria-setsize]')?.getAttribute('aria-setsize') === '100'", 'older page loaded');
  assert.ok(await mounted() < 30, 'Paging must keep the mounted DOM bounded');
  stage = 'accessible loaded navigation';
  await click('.conversation-history-navigation summary');
  await click('.conversation-history-navigation nav button');
  await until("document.activeElement?.id === 'conversation-message-virtual-message-02100'", 'first loaded message');
  const activeId = await read<string>("document.activeElement.id");
  await read("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'PageDown',altKey:true,bubbles:true,cancelable:true}))");
  await until("document.activeElement?.id === 'conversation-message-virtual-message-02101'", 'keyboard next');
  await read("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'PageUp',altKey:true,bubbles:true,cancelable:true}))");
  await until(`document.activeElement?.id === ${JSON.stringify(activeId)}`, 'keyboard previous');
  await read("(() => {const e=document.querySelector('.conversation-history-navigation input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'25');e.form.requestSubmit();})()");
  await until("document.activeElement?.id === 'conversation-message-virtual-message-02124'", 'jump to message number');
  await read("[...document.querySelectorAll('.conversation-history-navigation nav button')].find(x=>x.textContent.includes('Last loaded')).click()");
  await until("document.activeElement?.id === 'conversation-message-virtual-message-02199'", 'last loaded message');
  assert.ok(await mounted() < 30, 'Navigation must preserve bounded DOM');
  await click('.conversation-history-navigation summary');
  stage = 'search old message';
  await click('.sidebar details summary');
  await read("document.querySelector('#conversation-message-query').focus()");
  await client.send('Input.insertText', { text: 'AncientVirtualNeedle' }, session);
  await click('form:has(#conversation-message-query) button[type=submit]');
  await until("document.querySelector('ul[aria-label=\"Message search matches\"] button')", 'search match');
  await click('ul[aria-label="Message search matches"] button');
  await until(`document.activeElement?.id === ${JSON.stringify('conversation-message-' + targetId)}`, 'focused target');
  assert.ok(await mounted() < 30, 'Search window must remain virtualized');
  assert.equal(await read(`document.querySelector(${JSON.stringify(article(targetId))})?.textContent.includes('AncientVirtualNeedle')`), true);
  assert.equal(await read("!!document.querySelector('[aria-label=\"Newer conversation history\"]')"), true);
  stage = 'newer page';
  await read("[...document.querySelectorAll('.conversation-newer-controls button')].find(x => x.textContent.includes('Load newer messages')).click()");
  await until("document.querySelector('.virtual-conversation-list [aria-setsize]')?.getAttribute('aria-setsize') === '100'", 'newer page loaded');
  assert.ok(await mounted() < 30, 'Newer page must remain virtualized');
  stage = 'return latest';
  await read("[...document.querySelectorAll('.conversation-newer-controls button')].find(x => x.textContent.includes('Return to latest messages')).click()");
  await until(`document.querySelector(${JSON.stringify(article(latestId))}) && !document.querySelector('.conversation-newer-controls')`, 'latest restored');
  assert.ok(await mounted() < 30);
  stage = 'follow new saved output';
  const appended = store.addMessage(project.id, conversation.id, 'assistant', 'New live output after returning to latest.');
  await until(`document.querySelector(${JSON.stringify(article(appended.id))})`, 'live appended output followed');
  await read("(() => { const x=document.querySelector('.messages'); x.scrollTop=0; x.dispatchEvent(new Event('scroll')); })()");
  await until("[...document.querySelectorAll('button')].some(x => x.textContent.includes('Jump to latest'))", 'jump control');
  const top = await read<number>("document.querySelector('.messages').scrollTop");
  const next = store.addMessage(project.id, conversation.id, 'assistant', 'Second live output while reading older content.');
  await delay(1200);
  assert.ok(Math.abs(await read<number>("document.querySelector('.messages').scrollTop") - top) < 5, 'Reading position must remain stable');
  await click('.conversation-jump-latest button');
  await until(`document.querySelector(${JSON.stringify(article(next.id))})`, 'jump to live output');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, messages: 2200, productionAssets: true,
    boundedDom: true, olderAndNewerPaging: true, exactSearchFocus: true, returnLatest: true, liveAppendFollow: true,
    readingPositionPreserved: true, loadedNavigation: true, keyboardNavigation: true }));
} catch (error) {
  failure = new Error(`Virtual history smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error });
} finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try {
    if ('closeAllConnections' in server) server.closeAllConnections();
    const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok()));
  } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) { if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`); else failure = new AggregateError(errors, 'Isolated cleanup failed'); }
}
if (failure) throw failure;
