import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { ModelRegistry } from '../src/models.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { Store } from '../src/storage.js';

const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-research-selection-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown, stage = 'fixture';
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Selection fixture');
  const policy = store.getProjectPrivacyPolicy(project.id)!;
  const cloud = store.setProjectPrivacyPolicy(project.id, policy.revision, 'cloud-assisted');
  const remote = new RemoteResearchStore(store);
  const snapshots = Array.from({ length: 25 }, (_, i) => {
    const text = `The bridge is ${i % 2 ? 'not ' : ''}safe.\nCapacity is ${40 + i} percent.`;
    return remote.save(project.id, { url: `https://example.org/source-${i}`, title: `Snapshot ${i}`, text,
      sha256: createHash('sha256').update(text).digest('hex'), fetchedAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
      modifiedAt: null, publishedAt: null }, cloud.revision);
  });
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const s = server;
  if (!s.address()) await new Promise<void>((ok, fail) => { s.once('listening', ok); s.once('error', fail); });
  const address = s.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin, undefined, request => ['Fetch', 'XHR'].includes(String(request.resourceType)) && request.method === 'GET');
  const client = browser.client, session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) { if (await read<boolean>(expression)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const x = document.querySelector(${JSON.stringify(selector)}); if (!x || x.disabled) return false; x.click(); return true; })()`), true);
  }
  const button = (label: string) => `[...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(label)})`;
  async function clickText(label: string) {
    assert.equal(await read<boolean>(`(() => { const x = ${button(label)}; if (!x || x.disabled) return false; x.click(); return true; })()`), true);
  }
  stage = 'unlock';
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("!!document.querySelector('#workspace-projects')", 'navigation');
  stage = 'select';
  await click('#workspace-projects');
  await until("!!document.querySelector('#research-comparison-title')", 'comparison controls');
  const field = 'fieldset:has(legend)';
  const selected = `document.querySelector('[aria-label="Choose saved sources"]')`;
  await until(`${selected}?.querySelectorAll('input:checked').length === 20`, 'default selection');
  assert.equal(await read<number>(`${selected}.querySelectorAll('input').length`), 25);
  const checkbox = (title: string) => `[...${selected}.querySelectorAll('label')].find(e => e.textContent.includes(${JSON.stringify(title + ' ·')}))?.querySelector('input')`;
  const clickCheck = async (title: string) => assert.equal(await read<boolean>(`(() => { const e = ${checkbox(title)}; if (!e || e.disabled) return false; e.click(); return true; })()`), true);
  assert.equal(await read<boolean>(`(${checkbox('Snapshot 0')}).disabled`), true);
  await clickText('Clear selection');
  await until(`${selected}?.querySelectorAll('input:checked').length === 0`, 'clear selection');
  await clickCheck('Snapshot 0'); await clickCheck('Snapshot 24');
  await until(`${selected}?.querySelectorAll('input:checked').length === 2`, 'older and newer selected');
  stage = 'compare';
  await clickText('Compare sources');
  await until("document.querySelector('[aria-label=\"Source evidence observations\"]')?.children.length === 2", 'source observations');
  const text = await read<string>("document.querySelector('[aria-labelledby=research-comparison-title]').textContent");
  assert.match(text, /Snapshot 0/u); assert.match(text, /Snapshot 24/u);
  const observations = '[aria-label="Source evidence observations"]';
  const first = `${observations} li`;
  stage = 'preview';
  await click(first + ' button');
  await until("!!document.querySelector('[aria-label=\"Saved source preview\"] pre')", 'hash-bound preview');
  const preview = await read<string>("document.querySelector('[aria-label=\"Saved source preview\"]').textContent");
  assert.match(preview, /The bridge is safe/u);
  assert.ok(preview.includes(snapshots[0]!.sha256) || preview.includes(snapshots[24]!.sha256));
  await until("document.activeElement === document.querySelector('[aria-label=\"Saved source preview\"] h5')", 'preview heading focus');
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, session);
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, session);
  await until("!document.querySelector('[aria-label=\"Saved source preview\"]')", 'close preview');
  await until(`document.activeElement === document.querySelector(${JSON.stringify(first + ' button')})`, 'focus returned to preview trigger');
  stage = 'reset and refresh';
  await clickText('Use newest 20');
  await until(`!document.querySelector('[aria-label="Source evidence observations"]')`, 'old comparison hidden');
  await until(`${selected}?.querySelectorAll('input:checked').length === 20`, 'reset newest selection');
  assert.equal(await read<boolean>(`(${checkbox('Snapshot 0')}).checked`), false);
  const extraText = 'A new saved snapshot.';
  remote.save(project.id, { url: 'https://example.org/new', title: 'New snapshot', text: extraText,
    sha256: createHash('sha256').update(extraText).digest('hex'), fetchedAt: new Date(Date.UTC(2026, 1, 1)).toISOString(), modifiedAt: null, publishedAt: null }, cloud.revision);
  await clickText('Refresh saved sources');
  await until(`${selected}?.querySelectorAll('input').length === 26`, 'refreshed saved source list');
  await until(`(${checkbox('New snapshot')})?.checked`, 'newest default refreshed');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, seededSnapshots: 25,
    defaultNewest: 20, olderSelected: true, compared: 2, hashBoundPreview: true, keyboardFocusRestored: true,
    resetAndRefreshed: true, externalFetch: false }));
} catch (error) { failure = new Error(`Comparison smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error }); }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) { if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`); else failure = new AggregateError(errors, 'Isolated cleanup failed'); }
}
if (failure) throw failure;
