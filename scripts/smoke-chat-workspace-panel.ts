import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { synchronizeProjectKnowledge } from '../src/knowledge-index.js';

// Run against built production assets with a private database and browser profile.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-chat-panel-'));
process.env.ECHA_WORKSPACE_ROOT = directory;
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
let stage = 'fixture';
try {
  store = new Store(join(directory, 'store.db'));
  const first = store.createProject('Panel project A'), second = store.createProject('Panel project B');
  function seed(projectId: string, title: string, marker: string) {
    const conversation = store!.createConversation(projectId, title);
    const message = store!.addMessage(projectId, conversation.id, 'assistant', '# ' + marker + '\n\nSaved workspace preview.');
    const artifact = store!.createProjectArtifactFromMessage(projectId, conversation.id, message.id, 'panel-' + projectId);
    assert.ok(artifact);
    const task = store!.createTask(projectId, marker + ' task');
    return { conversation, artifact: artifact.artifact, task };
  }
  const a = seed(first.id, 'Panel conversation A', 'Private marker A');
  const b = seed(second.id, 'Panel conversation B', 'Private marker B');
  const rootA = join(directory, 'workspace-a'), rootB = join(directory, 'workspace-b');
  await mkdir(rootA); await mkdir(rootB);
  await writeFile(join(rootA, 'notes.md'), 'SharedSearchNeedle private A source context.');
  await writeFile(join(rootB, 'notes.md'), 'SharedSearchNeedle private B source context.');
  await synchronizeProjectKnowledge(store, first.id, rootA);
  await synchronizeProjectKnowledge(store, second.id, rootB);
  const searchMessage = store.addMessage(second.id, b.conversation.id, 'user', 'SharedSearchNeedle private B conversation.');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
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
    const state = await read(`({ view: document.querySelector('.app-shell')?.dataset.primaryView,
      project: document.querySelector('#project-context-select')?.value,
      toggle: !!document.querySelector('[aria-label="Open workspace panel"]'),
      panel: !!document.querySelector('.chat-side-panel'),
      active: document.activeElement?.outerHTML.slice(0, 250),
      searchResults: document.querySelector('.workspace-search-results')?.textContent?.slice(0, 500),
      dialog: document.querySelector('.command-palette')?.textContent?.slice(0, 600),
      toggleVisibility: getComputedStyle(document.querySelector('.chat-panel-toggle')).visibility,
      toggleRect: document.querySelector('.chat-panel-toggle')?.getBoundingClientRect().toJSON(),
      alerts: [...document.querySelectorAll('[role=alert]')].map(x => x.textContent?.slice(0, 160)),
      headings: [...document.querySelectorAll('h1,main h2')].map(x => x.textContent?.slice(0, 80)).slice(0, 12) })`);
    throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(state)}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const x = document.querySelector(${JSON.stringify(selector)}); if (!x) return false; x.focus(); x.click(); return true; })()`), true);
  }
  async function viewport(width: number) {
    await client.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  }
  stage = 'unlock';
  await viewport(1440);
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("!!document.querySelector('#workspace-chat')", 'navigation');
  await click('#workspace-chat');
  await until("!!document.querySelector('.chat-panel-toggle') && !!document.querySelector('.project-list .nav-item')", 'chat and project');
  async function selectProject(id: string) {
    const name = id === first.id ? 'Panel project A' : 'Panel project B';
    const match = `[...document.querySelectorAll('.project-list .nav-item')].find(x => x.textContent.includes(${JSON.stringify(name)}))`;
    await read(`(${match})?.click()`);
    await until(`(${match})?.getAttribute('aria-current') === 'page'`, 'selected project');
  }
  await selectProject(first.id);
  stage = 'artifact preview';
  await click('[aria-label="Open workspace panel"]');
  await until("document.activeElement?.textContent === 'Workspace'", 'panel heading focus');
  await until("document.querySelector('.chat-side-panel-markdown')?.textContent.includes('Private marker A')", 'saved artifact preview');
  assert.equal(await read("document.querySelector('.chat-side-panel')?.textContent.includes('Private marker B')"), false);
  assert.equal(await read<string>("document.querySelector('#chat-side-artifact')?.value"), a.artifact.id);
  stage = 'keyboard resize';
  const divider = '[aria-label="Resize workspace panel"]';
  await read(`document.querySelector(${JSON.stringify(divider)}).focus()`);
  async function key(key: string, code: string, virtual: number) {
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: virtual }, session);
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: virtual }, session);
  }
  await key('Home', 'Home', 36);
  await until(`document.querySelector(${JSON.stringify(divider)})?.getAttribute('aria-valuenow') === '30'`, 'minimum width');
  await key('ArrowLeft', 'ArrowLeft', 37);
  await until(`document.querySelector(${JSON.stringify(divider)})?.getAttribute('aria-valuenow') === '35'`, 'keyboard increase');
  await key('End', 'End', 35);
  await until(`document.querySelector(${JSON.stringify(divider)})?.getAttribute('aria-valuenow') === '60'`, 'maximum width');
  stage = 'tasks';
  await click('.chat-side-panel-tabs button:nth-child(2)');
  await until("document.querySelector('#chat-side-task')?.value === " + JSON.stringify(a.task.id), 'project task');
  assert.equal(await read("document.querySelector('.chat-side-panel')?.textContent.includes('Private marker B')"), false);
  stage = 'project isolation';
  await selectProject(second.id);
  await until("document.querySelector('.chat-side-panel-markdown')?.textContent.includes('Private marker B')", 'second project preview');
  assert.equal(await read("document.querySelector('.chat-side-panel')?.textContent.includes('Private marker A')"), false);
  assert.equal(await read<string>("document.querySelector('#chat-side-artifact')?.value"), b.artifact.id);
  stage = 'narrow layout';
  await viewport(390);
  await until("getComputedStyle(document.querySelector('.chat-panel-divider')).display === 'none' && getComputedStyle(document.querySelector('.conversation-pane')).visibility === 'hidden'", 'narrow panel layout settled');
  assert.equal(await read("getComputedStyle(document.querySelector('.conversation-pane')).visibility"), 'hidden');
  const bounds = await read<{ panel: number; workspace: number }>(`(() => {const p=document.querySelector('.chat-side-panel').getBoundingClientRect(), w=document.querySelector('.conversation-workspace').getBoundingClientRect();return {panel:p.width,workspace:w.width}})()`);
  assert.ok(Math.abs(bounds.panel - bounds.workspace) < 2, 'Narrow panel fills workspace');
  stage = 'close and focus';
  await click('[aria-label="Close workspace panel"]');
  await until("!document.querySelector('.chat-side-panel') && document.activeElement?.getAttribute('aria-label') === 'Open workspace panel'", 'close returns focus');
  stage = 'workspace search';
  await viewport(1440);
  await click('.command-palette-trigger');
  await until("document.querySelector('dialog.command-palette')?.open && document.activeElement?.id === 'command-palette-search'", 'search opens and focuses');
  await client.send('Input.insertText', { text: 'SharedSearchNeedle' }, session);
  await until("document.querySelector('ul[aria-label=\"Matching messages\"] button') && document.querySelector('ul[aria-label=\"Matching files\"] button')", 'chat and file results');
  assert.equal(await read("document.querySelector('.workspace-search-results')?.textContent.includes('private A')"), false);
  assert.equal(await read("document.querySelector('ul[aria-label=\"Matching messages\"]')?.textContent.includes('private B')"), true);
  await click('ul[aria-label="Matching files"] button');
  await until("document.querySelector('dialog.workspace-source-dialog')?.open && document.querySelector('.workspace-source-dialog pre')?.textContent.includes('private B source context')", 'verified source preview');
  await read("[...document.querySelectorAll('.workspace-source-dialog button')].find(x => x.textContent.includes('Close preview')).click()");
  await until("!document.querySelector('.workspace-source-dialog') && document.activeElement?.classList.contains('command-palette-trigger')", 'preview close restores focus');
  await click('.command-palette-trigger');
  await until("document.querySelector('.command-palette')?.open && document.activeElement?.id === 'command-palette-search'", 'search reopens');
  await client.send('Input.insertText', { text: 'SharedSearchNeedle' }, session);
  await until("!!document.querySelector('ul[aria-label=\"Matching messages\"] button')", 'message result after reopening');
  await click('ul[aria-label="Matching messages"] button');
  await until(`document.activeElement?.id === ${JSON.stringify('conversation-message-' + searchMessage.id)}`, 'matching message navigation');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, savedPreview: true,
    projectTasks: true, keyboardResize: true, projectIsolation: true, narrowLayout: true, focusRestored: true,
    workspaceSearch: true, verifiedFilePreview: true, messageNavigation: true }));
} catch (error) {
  failure = new Error(`Chat workspace smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error });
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
