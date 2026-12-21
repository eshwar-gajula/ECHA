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
const directory = await mkdtemp(join(tmpdir(), 'echa-research-comparison-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown, stage = 'fixture';
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Comparison fixture');
  const policy = store.getProjectPrivacyPolicy(project.id)!;
  const cloud = store.setProjectPrivacyPolicy(project.id, policy.revision, 'cloud-assisted');
  const remote = new RemoteResearchStore(store);
  for (const [url, text] of [
    ['https://example.org/one', 'The bridge is safe.\nCapacity is 40 percent.'],
    ['https://example.com/two', 'The bridge is not safe.\nCapacity is 60 percent.']
  ]) remote.save(project.id, { url: url!, title: `Fixture ${url!.split('/').at(-1)}`, text: text!,
    sha256: createHash('sha256').update(text!).digest('hex'), fetchedAt: new Date().toISOString(), modifiedAt: null, publishedAt: null }, cloud.revision);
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
  stage = 'compare';
  await click('#workspace-projects');
  await until("!!document.querySelector('#research-comparison-title')", 'comparison controls');
  await clickText('Compare sources');
  await until("document.querySelector('[aria-label=\"Source evidence observations\"]')?.children.length === 2", 'source observations');
  const text = await read<string>("document.querySelector('[aria-labelledby=research-comparison-title]').textContent");
  assert.match(text, /Publication date unknown/u); assert.match(text, /Potential passage disagreements/u);
  assert.match(text, /The bridge is not safe/u); assert.match(text, /capacity/iu);
  stage = 'preview';
  await clickText('Preview lines 1–1');
  await until("!!document.querySelector('[aria-label=\"Saved source preview\"] pre')", 'hash-bound preview');
  assert.match(await read<string>("document.querySelector('[aria-label=\"Saved source preview\"] pre').textContent"), /The bridge is (?:not )?safe/u);
  await until("document.activeElement === document.querySelector('[aria-label=\"Saved source preview\"] h5')", 'preview heading focus');
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, session);
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, session);
  await until("!document.querySelector('[aria-label=\"Saved source preview\"]')", 'close preview');
  await until(`document.activeElement === (${button('Preview lines 1–1')})`, 'focus returned to preview trigger');
  stage = 'focused comparison';
  const lateSources = [
    ['https://example.org/late-one', 24], ['https://example.com/late-two', 30]
  ] as const;
  for (const [url, value] of lateSources) {
    const text = Array.from({ length: 300 }, (_, i) => `Background paragraph ${i} with unrelated introductory material.`)
      .concat(`Orchard irrigation latency is ${value} ms.`).join('\n');
    remote.save(project.id, { url, title: `Fixture ${url.split('/').at(-1)}`, text,
      sha256: createHash('sha256').update(text).digest('hex'), fetchedAt: new Date().toISOString(), modifiedAt: null, publishedAt: null }, cloud.revision);
  }
  // Refresh the actual source list after inserting the additional isolated snapshots.
  await clickText('Refresh saved sources');
  await until("document.querySelector('[aria-label=\"Compare saved sources\"]') || [...document.querySelectorAll('label')].some(x => x.textContent.includes('Fixture late-one'))", 'new saved sources');
  await until("[...document.querySelectorAll('label')].some(x => x.textContent.includes('Fixture late-one'))", 'refreshed sources');
  await read("[...document.querySelectorAll('label')].find(x => x.textContent.includes('Focus comparison (optional)')).querySelector('input').focus()");
  await client.send('Input.insertText', { text: 'orchard irrigation latency' }, session);
  await clickText('Compare sources');
  await until("document.querySelector('[aria-label=\"Focused passage coverage\"]')?.children.length === 4", 'focused coverage');
  const focusedText = await read<string>("document.querySelector('[aria-label=\"Focused passage coverage\"]').textContent");
  assert.match(focusedText, /301 of 301/u); assert.match(focusedText, /No matching complete passage/u);
  assert.match(await read<string>("document.querySelector('[aria-label=\"Numeric disagreement cues\"]').textContent"), /Orchard irrigation latency is 30 ms/u);
  await clickText('Preview focused passage');
  await until("!!document.querySelector('[aria-label=\"Saved source preview\"] pre')", 'focused hash-bound preview');
  assert.match(await read<string>("document.querySelector('[aria-label=\"Saved source preview\"] pre').textContent"), /Orchard irrigation latency/u);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, seededSnapshots: true,
    dateProvenance: true, disagreement: true, hashBoundPreview: true, keyboardFocusRestored: true, focusedLatePassage: true, externalFetch: false }));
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
