import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createCanvas } from '@napi-rs/canvas';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

// Uses an isolated loopback HTTP fixture. No real image model is invoked.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-image-generation-ui-'));
const previousEndpoint = process.env.ECHA_LOCAL_IMAGE_GENERATION_URL;
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let fixture: Server | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  const png = createCanvas(256, 256).toBuffer('image/png');
  const calls: Array<{ path: string; method: string; body: Record<string, unknown> }> = [];
  fixture = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) {
      body += String(chunk);
      if (body.length > 16_384) { response.writeHead(413).end(); return; }
    }
    try { calls.push({ path: request.url ?? '', method: request.method ?? '', body: JSON.parse(body) as Record<string, unknown> }); }
    catch { response.writeHead(400).end(); return; }
    if (calls.length === 2) return; // Remain pending until the UI cancels.
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ images: [png.toString('base64')] }));
  });
  await new Promise<void>((ok, fail) => { fixture!.once('error', fail); fixture!.listen(0, '127.0.0.1', ok); });
  const fixtureAddress = fixture.address(); assert.ok(fixtureAddress && typeof fixtureAddress !== 'string');
  process.env.ECHA_LOCAL_IMAGE_GENERATION_URL = `http://127.0.0.1:${fixtureAddress.port}`;
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Image generation fixture');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const s = server;
  if (!s.address()) await new Promise<void>((ok, fail) => { s.once('listening', ok); s.once('error', fail); });
  const address = s.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  let approvals = 0;
  page = await createPage(browser.client, origin + '/', undefined, request => {
    if (approvals >= 2 || request.method !== 'POST' || typeof request.url !== 'string' ||
        request.contentType !== 'application/json' || typeof request.postData !== 'string') return false;
    const url = new URL(request.url);
    if (url.origin !== origin || url.pathname !== `/v1/projects/${project.id}/images/generate` || url.search) return false;
    try {
      const body = JSON.parse(request.postData) as Record<string, unknown>;
      if (body.prompt !== 'Synthetic image fixture' || body.width !== 256 || body.height !== 256 ||
          body.steps !== 20 || Object.keys(body).some(key => !['prompt', 'width', 'height', 'steps'].includes(key))) return false;
    } catch { return false; }
    approvals++; return true;
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 250; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    const state = await read("document.querySelector('.local-image-generation')?.textContent");
    throw new Error(`Timed out waiting for ${label}: ${String(state)}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const el=document.querySelector(${JSON.stringify(selector)});if(!el)return false;el.focus();el.click();return true})()`), true);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("document.querySelector('#workspace-artifacts')", 'artifact navigation');
  await click('#workspace-artifacts');
  await until("document.querySelector('.artifact-image-tools')", 'image tools');
  await read("document.querySelector('.artifact-image-tools').open = true");
  const panel = '.local-image-generation';
  await until(`document.querySelector('${panel} fieldset:not(:disabled)')`, 'configured generation');
  assert.equal(await read(`document.querySelector('${panel} input[type=checkbox]').checked`), false);
  assert.equal(await read(`document.querySelector('${panel} button[type=submit]').disabled`), true);
  assert.equal(calls.length, 0);
  await read("document.querySelector('#local-image-prompt').focus()");
  await client.send('Input.insertText', { text: 'Synthetic image fixture' }, session);
  await read(`(() => { const change=(id,value)=>{const el=document.getElementById(id);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);
    el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};
    change('local-image-width','256');change('local-image-height','256'); })()`);
  await click(`${panel} input[type=checkbox]`);
  await until(`!document.querySelector('${panel} button[type=submit]').disabled`, 'explicit consent');
  await click(`${panel} button[type=submit]`);
  await until(`document.querySelector('${panel} .local-image-generation-preview img')?.naturalWidth === 256`, 'PNG preview');
  assert.equal(await read(`document.querySelector('${panel} .local-image-generation-preview a').download`), 'echa-generated-image.png');
  assert.equal(await read(`document.querySelector('${panel} input[type=checkbox]').checked`), false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.path, '/sdapi/v1/txt2img'); assert.equal(calls[0]?.method, 'POST');
  assert.equal(calls[0]?.body.save_images, false); assert.equal(calls[0]?.body.batch_size, 1);
  await read(`[...document.querySelectorAll('${panel} button')].find(x=>x.textContent.includes('Discard image')).click()`);
  await until(`!document.querySelector('${panel} .local-image-generation-preview')`, 'discard');
  await click(`${panel} input[type=checkbox]`);
  await click(`${panel} button[type=submit]`);
  for (let i = 0; i < 250 && calls.length < 2; i++) await delay(100);
  assert.equal(calls.length, 2);
  await read(`[...document.querySelectorAll('${panel} button')].find(x=>x.textContent.includes('Cancel generation')).click()`);
  await until(`document.querySelector('${panel}')?.textContent.includes('Stopped waiting for generation')`, 'cancelled');
  assert.equal(await read(`!!document.querySelector('${panel} .local-image-generation-preview')`), false);
  assert.equal(approvals, 2);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, fixtureRequests: calls.length,
    configured: true, explicitConsent: true, preview: '256x256 PNG', downloadLink: true, discarded: true, cancelled: true,
    limitation: 'Synthetic loopback AUTOMATIC1111 fixture; no real model or GPU inference.' }));
} catch (error) { failure = error; }
finally {
  if (previousEndpoint === undefined) delete process.env.ECHA_LOCAL_IMAGE_GENERATION_URL;
  else process.env.ECHA_LOCAL_IMAGE_GENERATION_URL = previousEndpoint;
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try {
    if ('closeAllConnections' in server) server.closeAllConnections();
    const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok()));
  } catch (error) { errors.push(error); }
  if (fixture) try {
    fixture.closeAllConnections();
    const f = fixture; await new Promise<void>((ok, fail) => f.close(error => error ? fail(error) : ok()));
  } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) {
    if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`);
    else failure = new AggregateError(errors, 'Isolated cleanup failed');
  }
}
if (failure) throw failure;
