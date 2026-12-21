import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

// Uses built production assets and a private, temporary service and browser profile.
// The timing files are controlled fixtures. No inference or external service is used.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
// The Windows cleanup helper launches Windows PowerShell, whose module paths
// must not be inherited from a PowerShell 7 parent.
for (const key of Object.keys(process.env)) {
  if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
}
const directory = await mkdtemp(join(tmpdir(), 'echa-timing-ui-'));
const store = new Store(join(directory, 'echa.db'));
const project = store.createProject('Workspace UI smoke');
const task = store.createTask(project.id, 'Inspect local workspace');
store.recordBrowserActivity(project.id, task.id, 'browser.page-read', 'succeeded');
const conversation = store.createConversation(project.id, 'Viewport smoke');
for (let i = 0; i < 40; i++) store.addMessage(project.id, conversation.id, i % 2 ? 'assistant' : 'user',
  `Message ${i}: ` + 'A local conversation with enough text to exercise scrolling. '.repeat(8));
const token = randomBytes(32).toString('hex');
const app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
let nonReadRequests = 0;
const server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => {
  if (!['GET', 'HEAD'].includes(request.method)) nonReadRequests++;
  return app.fetch(request);
} });
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let stage = 'startup';
try {
  await new Promise<void>((ok, fail) => { server.once('listening', ok); server.once('error', fail); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`, undefined, request => {
    if (typeof request.method === 'string' && !['GET', 'HEAD'].includes(request.method.toUpperCase())) nonReadRequests++;
    return false;
  });
  const client = browser.client;
  assert.ok(client.supportsCommand('Emulation.setDeviceMetricsOverride'));
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, page.sessionId);
  const read = <T>(expression: string) => evaluate<T>(client, page.sessionId, expression);
  async function until(expression: string) {
    for (let i = 0; i < 200; i++) {
      if (await read<boolean>(expression)) return;
      await delay(100);
    }
    const state = await read(`({dialogOpen: !!document.querySelector('dialog.command-palette')?.open,
      activeTag: document.activeElement?.tagName, activeId: document.activeElement?.id,
      triggerFocused: !!document.activeElement?.classList.contains('command-palette-trigger'), keys: window.__smokeKeys})`);
    throw new Error('Timed out waiting for the browser UI: ' + JSON.stringify(state));
  }
  async function click(selector: string) {
    const clicked = await read<boolean>(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
    assert.ok(clicked, 'Expected control is present');
  }
  async function key(key: string, code: string, modifiers = 0) {
    const windowsVirtualKeyCode = ({ Escape: 27, Enter: 13, k: 75, ArrowDown: 40, ArrowUp: 38 } as Record<string, number>)[key];
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers, windowsVirtualKeyCode }, page.sessionId);
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers, windowsVirtualKeyCode }, page.sessionId);
  }
  await until("!!document.querySelector('#api-token')");
  stage = 'command palette';
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, page.sessionId);
  await click('form button[type="submit"], .unlock-card button');
  await until("!!document.querySelector('#workspace-settings')");
  await until("!!document.querySelector('.command-palette-trigger')");
  await read("document.querySelector('.command-palette-trigger').focus()");
  const triggerFocus = await read<{ focused: boolean; width: number; visible: boolean; active: string }>(
    "({focused:document.activeElement?.classList.contains('command-palette-trigger'),width:window.innerWidth,visible:!!document.querySelector('.command-palette-trigger')?.getClientRects().length,active:document.activeElement?.tagName})");
  assert.equal(triggerFocus.focused, true, 'Command trigger focus: ' + JSON.stringify(triggerFocus));
  await read(`(() => { window.__smokeKeys = []; for (const type of ['keydown', 'keyup', 'cancel', 'close']) {
    document.addEventListener(type, e => {
      const capture = () => ({ tag: document.activeElement?.tagName, trigger: !!document.activeElement?.classList.contains('command-palette-trigger'),
        search: document.activeElement?.id === 'command-palette-search', open: !!document.querySelector('dialog.command-palette')?.open });
      if (window.__smokeKeys.length < 24) {
        const key = ['k', 'Escape', 'Enter', 'ArrowDown', 'ArrowUp'].includes(e.key) ? e.key : 'other';
        window.__smokeKeys.push([type, key, capture()]);
        if (type === 'keydown' || type === 'close') queueMicrotask(() => window.__smokeKeys.push(['after-' + type, key, capture()]));
      }
    }, true);
  } })()`);
  await key('k', 'KeyK', 2);
  await until("document.querySelector('dialog.command-palette')?.open && document.activeElement?.id === 'command-palette-search'");
  await key('Escape', 'Escape');
  await until("!document.querySelector('dialog.command-palette').open && document.activeElement?.classList.contains('command-palette-trigger')");
  await key('k', 'KeyK', 2);
  await until("document.activeElement?.id === 'command-palette-search'");
  await client.send('Input.insertText', { text: 'Open Activity' }, page.sessionId);
  await until("document.querySelector('dialog.command-palette [role=status]')?.textContent.includes('1 action found')");
  await key('ArrowDown', 'ArrowDown');
  await until("document.activeElement?.textContent === 'Open Activity'");
  await key('ArrowUp', 'ArrowUp');
  await until("document.activeElement?.id === 'command-palette-search'");
  await key('Enter', 'Enter');
  await until("!!document.querySelector('[data-primary-view=activity]') && !!document.querySelector('h1#activity-center-title')");
  await until("document.activeElement?.hasAttribute('data-workspace-focus')");
  stage = 'activity filters';
  await until("document.querySelectorAll('.activity-event').length >= 2");
  assert.equal(await read("document.querySelector('.activity-filters legend').textContent"), 'Filter activity timeline');
  await read(`(() => {
    const select = document.querySelector('.activity-filters select');
    select.value = 'browser'; select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await until("document.querySelector('.activity-filter-hint').textContent.includes('Showing 1 of')");
  assert.equal(await read<number>("document.querySelectorAll('.activity-event').length"), 1);
  await click('.activity-filters button');
  await until("document.querySelector('.activity-filter-hint').textContent.includes('Filters apply to loaded activity')");
  await until("document.querySelectorAll('.activity-event').length >= 2");
  await click('#workspace-settings');
  stage = 'timing comparison';
  await until("[...document.querySelectorAll('section h4')].some(h => h.textContent === 'Compare browser timing samples')");
  const sample = {
    format: 1, capturedAt: '2026-12-15T12:00:00.000Z', sampleDurationMs: 60_000,
    navigation: { domContentLoadedMs: 100, loadMs: 200 }, interactions: { count: 30, p50Ms: 24, p95Ms: 48 },
    longTasks: { count: 2, totalMs: 120 }, supported: { events: true, longTasks: true }
  };
  const baseline = join(directory, 'baseline.json');
  const candidate = join(directory, 'candidate.json');
  const invalid = join(directory, 'invalid.json');
  await writeFile(baseline, JSON.stringify(sample));
  await writeFile(candidate, JSON.stringify({ ...sample, interactions: { count: 30, p50Ms: 16, p95Ms: 36 },
    longTasks: { count: 1, totalMs: 60 } }));
  await writeFile(invalid, JSON.stringify({ ...sample, privateField: 'must be rejected' }));
  for (const method of ['DOM.getDocument', 'DOM.querySelector', 'DOM.setFileInputFiles']) {
    assert.ok(client.supportsCommand(method), `Browser must support ${method}`);
  }
  async function choose(slot: string, file: string) {
    const document = await client.send('DOM.getDocument', {}, page.sessionId);
    const root = (document.root as { nodeId: number }).nodeId;
    const query = await client.send('DOM.querySelector', { nodeId: root, selector: `input[type=file][id$="-${slot}"]` }, page.sessionId);
    assert.ok(typeof query.nodeId === 'number' && query.nodeId > 0, 'Labeled file control exists');
    await client.send('DOM.setFileInputFiles', { nodeId: query.nodeId, files: [file] }, page.sessionId);
  }
  assert.equal(await read<boolean>(`(() => ['baseline', 'candidate'].every(slot => {
    const input = document.querySelector('input[type=file][id$="-' + slot + '"]');
    return input && input.labels.length === 1 && !!document.getElementById(input.getAttribute('aria-describedby'));
  }))()`), true, 'File controls have labels and status descriptions');
  await choose('baseline', baseline);
  await until("document.querySelector('input[id$=\"-baseline\"]').getAttribute('aria-describedby') && [...document.querySelectorAll('[role=status]')].some(x => x.textContent.includes('Loaded 2026-12-15'))");
  await choose('candidate', invalid);
  await until("[...document.querySelectorAll('[role=alert]')].some(x => x.textContent.includes('valid format 1'))");
  assert.equal(await read<boolean>("!!document.querySelector('table caption')"), false);
  await choose('candidate', candidate);
  await until("!!document.querySelector('table caption')");
  assert.equal(await read("document.querySelector('.timing-comparison-table caption').textContent"), 'Baseline and candidate timing differences');
  assert.equal(await read<number>("document.querySelectorAll('.timing-comparison-table thead th[scope=col]').length"), 4);
  assert.equal(await read<number>("document.querySelectorAll('.timing-comparison-table tbody th[scope=row]').length"), 9);
  assert.equal(await read("([...document.querySelectorAll('.timing-comparison-table tr')].find(r => r.textContent.includes('Event p95'))).textContent.includes('-12 (-25%)')"), true);
  assert.equal(await read("document.querySelector('.timing-comparison-table').parentElement.textContent.includes('comparability unverified')"), true);
  assert.equal(nonReadRequests, 0, 'Selecting timing files must not upload them');
  await read(`([...document.querySelectorAll('button')].find(x => x.textContent.includes('Clear comparison'))).click()`);
  await until("!document.querySelector('.timing-comparison-table')");
  stage = 'conversation viewport';
  await click('#workspace-chat');
  await until("document.querySelectorAll('.messages article.message').length === 40 && !!document.querySelector('.messages')");
  const position = () => read<{ top: number; height: number; client: number }>(
    "(() => { const e = document.querySelector('.messages'); return {top:e.scrollTop,height:e.scrollHeight,client:e.clientHeight}; })()");
  await until("(() => { const e = document.querySelector('.messages'); return e.scrollHeight - e.clientHeight - e.scrollTop <= 80; })()");
  assert.ok((await position()).height > (await position()).client, 'Conversation must overflow');
  await read("document.querySelector('.messages').scrollTop = 0");
  await until("[...document.querySelectorAll('button')].some(b => b.textContent.includes('Jump to latest'))");
  const before = await position();
  store.addMessage(project.id, conversation.id, 'assistant', 'New message while reading earlier history.');
  await until("document.querySelectorAll('.messages article.message').length === 41");
  const after = await position();
  assert.ok(Math.abs(after.top - before.top) < 5, 'New message must preserve reading position');
  await read("([...document.querySelectorAll('button')].find(b => b.textContent.includes('Jump to latest'))).click()");
  await until("(() => { const e = document.querySelector('.messages'); return e.scrollHeight - e.clientHeight - e.scrollTop <= 80; })()");
  assert.equal(await read("!!document.querySelector('.conversation-jump-latest')"), false);
  stage = 'mobile viewport';
  await client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, page.sessionId);
  await until("window.innerWidth <= 400");
  const mobile = await read<{ width: number; scrollWidth: number }>(
    "({width: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth})");
  assert.ok(mobile.scrollWidth <= mobile.width + 1, 'Mobile page must not overflow horizontally');
  assert.equal(await read("!!document.querySelector('#message-draft')"), true);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    localFiles: true, invalidRejected: true, accessibleTable: true, noUploads: true, cleared: true,
    commandPalette: true, keyboardFocusRestored: true, activityFilters: true,
    conversationScroll: true, mobileWidth: true }));
  page.close();
} catch (error) {
  throw new Error(`Browser UI smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error });
} finally {
  try { await browser?.close(); }
  catch { console.warn('The isolated browser profile could not be fully removed.'); }
  app.dispose();
  if ('closeAllConnections' in server) server.closeAllConnections();
  await new Promise<void>((ok, fail) => server.close(error => error ? fail(error) : ok()));
  store.close();
  await rm(directory, { recursive: true, force: true });
}
