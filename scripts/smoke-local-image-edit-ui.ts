import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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

// A synthetic file and loopback img2img fixture exercise the production UI and real API.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-image-edit-ui-'));
const previousEndpoint = process.env.ECHA_LOCAL_IMAGE_GENERATION_URL;
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let fixture: Server | undefined, browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined, failure: unknown;
try {
  const canvas = createCanvas(256, 256), context = canvas.getContext('2d');
  context.fillStyle = '#296c50'; context.fillRect(0, 0, 256, 256);
  const png = canvas.toBuffer('image/png'), sourcePath = join(directory, 'synthetic.png');
  await writeFile(sourcePath, png);
  const calls: Array<{ path: string; method: string; body: Record<string, unknown> }> = [];
  fixture = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) {
      body += String(chunk);
      if (body.length > 128_000) { response.writeHead(413).end(); return; }
    }
    try { calls.push({ path: request.url ?? '', method: request.method ?? '', body: JSON.parse(body) as Record<string, unknown> }); }
    catch { response.writeHead(400).end(); return; }
    if (calls.length === 2) return; // Wait for the UI to cancel the second request.
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ images: [png.toString('base64')] }));
  });
  await new Promise<void>((ok, fail) => { fixture!.once('error', fail); fixture!.listen(0, '127.0.0.1', ok); });
  const fixtureAddress = fixture.address(); assert.ok(fixtureAddress && typeof fixtureAddress !== 'string');
  process.env.ECHA_LOCAL_IMAGE_GENERATION_URL = `http://127.0.0.1:${fixtureAddress.port}`;
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Image editing fixture'), token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  let accepted = 0;
  const expected = { prompt: 'Synthetic image edit', width: 256, height: 256, steps: 20, denoising: 0.5 };
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname.endsWith('/images/edit')) {
      // CDP omits file bytes from multipart postData. Independently check the
      // complete authenticated request before allowing it to reach the API.
      if (url.pathname !== `/v1/projects/${project.id}/images/edit` || url.search ||
          request.headers.get('authorization') !== `Bearer ${token}`) return new Response(null, { status: 403 });
      const form = await request.clone().formData();
      const source = form.get('source'), options = form.get('options');
      if (!(source instanceof File) || source.type !== 'image/png' || source.size !== png.length ||
          !Buffer.from(await source.arrayBuffer()).equals(png) || typeof options !== 'string' ||
          options !== JSON.stringify(expected) || [...form.keys()].length !== 2) return new Response(null, { status: 400 });
      accepted++;
    }
    return api.fetch(request);
  } });
  const s = server;
  if (!s.address()) await new Promise<void>((ok, fail) => { s.once('listening', ok); s.once('error', fail); });
  const address = s.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  let approvals = 0;
  page = await createPage(browser.client, origin + '/', undefined, request => {
    if (approvals >= 2 || request.method !== 'POST' || typeof request.url !== 'string' ||
        !request.contentType?.startsWith('multipart/form-data;')) return false;
    const url = new URL(request.url);
    if (url.origin !== origin || url.pathname !== `/v1/projects/${project.id}/images/edit` || url.search) return false;
    approvals++; return true;
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 250; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const x=document.querySelector(${JSON.stringify(selector)}); if(!x || x.disabled)return false;x.focus();x.click();return true;})()`), true);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("document.querySelector('#workspace-artifacts')", 'navigation');
  await click('#workspace-artifacts');
  await until("document.querySelector('.artifact-image-tools')", 'image tools');
  await read("document.querySelector('.artifact-image-tools').open = true");
  const panel = '.local-image-edit';
  await until(`document.querySelector('${panel} fieldset:not(:disabled)')`, 'configured editing');
  assert.equal(await read(`document.querySelector('${panel} input[type=checkbox]').checked`), false);
  assert.equal(await read(`document.querySelector('${panel} button[type=submit]').disabled`), true);
  const documentNode = await client.send('DOM.getDocument', {}, session);
  const root = documentNode.root as { nodeId: number };
  const inputNode = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: `${panel} input[type=file]` }, session);
  assert.ok(inputNode.nodeId);
  await client.send('DOM.setFileInputFiles', { nodeId: inputNode.nodeId, files: [sourcePath] }, session);
  await until(`document.querySelector('${panel} .local-image-edit-source')?.naturalWidth === 256`, 'source preview');
  await read(`document.querySelector('${panel} textarea').focus()`);
  await client.send('Input.insertText', { text: expected.prompt }, session);
  await read(`(() => { const fields = document.querySelectorAll('${panel} input[type=number]');
    for (const input of [fields[0], fields[1]]) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'256');
      input.dispatchEvent(new Event('input',{bubbles:true})); input.dispatchEvent(new Event('change',{bubbles:true})); } })()`);
  assert.equal(calls.length, 0);
  await click(`${panel} input[type=checkbox]`);
  await until(`!document.querySelector('${panel} button[type=submit]').disabled`, 'consent');
  await click(`${panel} button[type=submit]`);
  await until(`document.querySelector('${panel} .local-image-edit-result img')?.naturalWidth === 256`, 'edited preview');
  assert.equal(await read(`document.querySelector('${panel} .local-image-edit-result a').download`), 'echa-edited-image.png');
  assert.equal(await read(`document.querySelector('${panel} input[type=checkbox]').checked`), false);
  assert.equal(calls.length, 1); assert.equal(accepted, 1);
  assert.equal(calls[0]?.path, '/sdapi/v1/img2img'); assert.equal(calls[0]?.method, 'POST');
  assert.equal(calls[0]?.body.save_images, false); assert.equal(calls[0]?.body.denoising_strength, 0.5);
  assert.equal((calls[0]?.body.init_images as unknown[])?.length, 1);
  await read(`[...document.querySelectorAll('${panel} button')].find(x=>x.textContent.includes('Discard image')).click()`);
  await until(`!document.querySelector('${panel} .local-image-edit-result')`, 'discard');
  await click(`${panel} input[type=checkbox]`); await click(`${panel} button[type=submit]`);
  for (let i = 0; i < 250 && calls.length < 2; i++) await delay(100);
  assert.equal(calls.length, 2); assert.equal(accepted, 2);
  await read(`[...document.querySelectorAll('${panel} button')].find(x=>x.textContent.includes('Cancel editing')).click()`);
  await until(`document.querySelector('${panel} [role=status]')?.textContent.includes('Stopped waiting for editing')`, 'cancel');
  assert.equal(await read(`!!document.querySelector('${panel} .local-image-edit-result')`), false);
  assert.equal(approvals, 2);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, fixtureRequests: calls.length,
    scopedApprovals: approvals, explicitConsent: true, preview: '256x256 PNG', downloadLink: true, discarded: true, cancelled: true,
    limitation: 'Synthetic loopback img2img fixture; no real image model or GPU inference.' }));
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
    const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok()));
  } catch (error) { errors.push(error); }
  if (fixture) try {
    fixture.closeAllConnections(); const local = fixture;
    await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok()));
  } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) {
    if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`);
    else failure = new AggregateError(errors, 'Isolated cleanup failed');
  }
}
if (failure) throw failure;
