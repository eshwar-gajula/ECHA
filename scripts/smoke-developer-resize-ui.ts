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

// Production assets and authenticated API, using an isolated database and browser profile.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-developer-resize-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown, stage = 'fixture';
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Developer resize fixture');
  const task = store.createTask(project.id, 'Inspect resize fixture');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)}); if(!e||e.disabled)return false; e.click();return true})()`), true);
  }
  async function viewport(width: number, height = 900) {
    await client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, session);
  }
  async function unlock() {
    await until("document.querySelector('#api-token')", 'unlock form');
    await read("document.querySelector('#api-token').focus()");
    await client.send('Input.insertText', { text: token }, session);
    await click('.unlock-card button');
    await until("document.querySelector('#workspace-developer')", 'workspace navigation');
  }
  async function openDeveloper() {
    await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(project.id)})`, 'project option');
    await read(`(() => {const e=document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await click('#workspace-developer');
    await until("document.querySelector('#developer-title') && document.querySelector('.developer-task-button')", 'developer task list');
  }
  const divider = '[role="separator"][aria-label="Resize task list"]';
  const dividerValue = `document.querySelector(${JSON.stringify(divider)})?.getAttribute('aria-valuenow')`;
  async function key(key: string, code: string, virtual: number, shift = false) {
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: virtual, modifiers: shift ? 8 : 0 }, session);
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: virtual, modifiers: shift ? 8 : 0 }, session);
  }
  async function value(expected: number) { await until(`${dividerValue} === '${expected}'`, `separator value ${expected}`); }
  await viewport(1600); await unlock(); await openDeveloper();
  stage = 'keyboard';
  await until(`document.querySelector(${JSON.stringify(divider)})`, 'task list separator');
  const dom = await client.send('DOM.getDocument', {}, session);
  const node = await client.send('DOM.querySelector', { nodeId: (dom.root as { nodeId: number }).nodeId, selector: divider }, session);
  const tree = await client.send('Accessibility.getPartialAXTree', { nodeId: node.nodeId, fetchRelatives: false }, session);
  const ax = (tree.nodes as Array<{ name?: { value?: string }; role?: { value?: string } }>)[0];
  assert.equal(ax?.name?.value, 'Resize task list'); assert.equal(ax?.role?.value, 'separator');
  await read(`document.querySelector(${JSON.stringify(divider)}).focus()`);
  await key('Home', 'Home', 36); await value(22);
  await key('ArrowRight', 'ArrowRight', 39); await value(24);
  await key('ArrowRight', 'ArrowRight', 39, true); await value(29);
  await key('End', 'End', 35); await value(48);
  await key('ArrowLeft', 'ArrowLeft', 37); await value(46);
  stage = 'pointer';
  await read(`document.querySelector(${JSON.stringify(divider)}).scrollIntoView({block:'center',inline:'center'})`);
  const point = await read<{ x: number; y: number; gridWidth: number }>(`(() => {const r=document.querySelector(${JSON.stringify(divider)}).getBoundingClientRect(), g=document.querySelector('.developer-grid').getBoundingClientRect(); return {x:r.x+r.width/2,y:(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2,gridWidth:g.width};})()`);
  assert.ok(point.gridWidth > 800 && point.y > 0 && point.y < 900, 'Desktop divider must be visible');
  const hit = await read<string>(`document.elementFromPoint(${point.x},${point.y})?.outerHTML.slice(0,240) ?? 'none'`);
  assert.match(hit, /developer-panel-resizer|aria-hidden="true"/, `Divider must receive pointer events at ${JSON.stringify(point)}: ${hit}`);
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y }, session);
  await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 }, session);
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x - point.gridWidth * .12, y: point.y, button: 'left', buttons: 1 }, session);
  await until(`Number(${dividerValue}) < 42`, 'pointer movement');
  await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x - point.gridWidth * .12, y: point.y, button: 'left', buttons: 0, clickCount: 1 }, session);
  const resized = Number(await read<string>(dividerValue));
  assert.ok(resized >= 30 && resized <= 38, `Pointer drag should reduce rail width, got ${resized}`);
  stage = 'persistence';
  await until(`localStorage.getItem('echa.developer.taskRailPercent.v1') === '${resized}'`, 'saved width');
  await client.send('Page.reload', {}, session);
  await unlock(); await openDeveloper(); await value(resized);
  stage = 'narrow layout';
  await viewport(390, 844);
  await until(`getComputedStyle(document.querySelector(${JSON.stringify(divider)})).display === 'none'`, 'hidden narrow divider');
  const bounds = await read<{ rail: { x: number; y: number; width: number; height: number }; work: { x: number; y: number; width: number } }>(`(() => {const a=document.querySelector('.developer-task-rail').getBoundingClientRect(), b=document.querySelector('.developer-work-column').getBoundingClientRect();return {rail:{x:a.x,y:a.y,width:a.width,height:a.height},work:{x:b.x,y:b.y,width:b.width}};})()`);
  assert.ok(Math.abs(bounds.rail.x - bounds.work.x) < 2 && Math.abs(bounds.rail.width - bounds.work.width) < 2 && bounds.work.y >= bounds.rail.y + bounds.rail.height - 1, 'Narrow panels should stack at full width');
  assert.equal(await read(`document.querySelector(${JSON.stringify(divider)}).getClientRects().length`), 0);
  assert.ok(store.getTask(project.id, task.id));
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realApi: true,
    accessibleSeparator: true, keyboardResize: true, pointerResize: true, persistedAfterReload: true, narrowStacked: true, resized }));
} catch (error) { failure = new Error(`Developer resize smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error }); }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
