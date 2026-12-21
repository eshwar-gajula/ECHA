import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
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
import { ProjectImageAssets } from '../src/project-image-assets.js';
import { Store } from '../src/storage.js';

// Real production UI and Edge, synthetic loopback img2img. No live model inference is claimed.
const directory = await mkdtemp(join(tmpdir(), 'echa-image-reference-ui-'));
const previous = process.env.ECHA_LOCAL_IMAGE_GENERATION_URL;
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined, fixture: Server | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let registry: ModelRegistry | undefined, failure: unknown;
try {
  const executable = discoverBrowserExecutable(); assert.ok(executable);
  for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
  const canvas = createCanvas(256, 256), context = canvas.getContext('2d');
  context.fillStyle = '#296c50'; context.fillRect(0, 0, 256, 256);
  const png = canvas.toBuffer('image/png'), calls: Array<Record<string, unknown>> = [];
  fixture = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/sdapi/v1/img2img') { response.writeHead(404).end(); return; }
    const chunks: Buffer[] = []; let size = 0;
    for await (const chunk of request) { const bytes = Buffer.from(chunk); size += bytes.length; if (size > 1_000_000) { response.writeHead(413).end(); return; } chunks.push(bytes); }
    try { calls.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>); }
    catch { response.writeHead(400).end(); return; }
    if (calls.length === 2) return; // Remain pending until user cancellation.
    response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ images: [png.toString('base64')] }));
  });
  await new Promise<void>((ok, fail) => { fixture!.once('error', fail); fixture!.listen(0, '127.0.0.1', ok); });
  const endpoint = fixture.address(); assert.ok(endpoint && typeof endpoint !== 'string');
  process.env.ECHA_LOCAL_IMAGE_GENERATION_URL = `http://127.0.0.1:${endpoint.port}`;
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Reference fixture'), other = store.createProject('Other project');
  const assets = new ProjectImageAssets(store.db), signal = new AbortController().signal;
  const image = await assets.save(project.id, 'Green source', png, 'source', signal);
  await assets.save(other.id, 'Foreign source', png, 'foreign', signal);
  const token = randomBytes(32).toString('hex'); registry = new ModelRegistry([]);
  app = createApi(store, token, registry, process.env.ECHA_SMOKE_WEB_DIR ?? resolve('web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server; if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`; browser = await launchIsolatedBrowser(executable);
  let approvals = 0;
  page = await createPage(browser.client, origin + '/', undefined, request => {
    if (request.method !== 'POST' || typeof request.url !== 'string' || !request.contentType?.startsWith('multipart/form-data;')) return false;
    const url = new URL(request.url);
    if (url.origin !== origin || url.pathname !== `/v1/projects/${project.id}/images/edit` || url.search || approvals >= 2) return false;
    approvals++; return true;
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 150; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error('Timed out: ' + label + ' ' + JSON.stringify(await read('([...document.querySelectorAll("[role=alert]")].map(e=>e.textContent))')));
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return false;e.click();return true})()`), true);
  }
  async function switchProject(id: string) {
    await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(id)});e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(id)}`, 'project switch');
  }
  async function clickText(selector: string, label: string) {
    assert.equal(await read<boolean>(`(() => {const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(x=>x.textContent.includes(${JSON.stringify(label)}));if(!e||e.disabled)return false;e.click();return true})()`), true);
  }
  await until('document.querySelector("#api-token")', 'unlock');
  await read('document.querySelector("#api-token").focus()'); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button'); await until('document.querySelector("#project-context-select")?.options.length >= 2', 'projects');
  if (await read<string>('document.querySelector("#project-context-select").value') !== project.id) await switchProject(project.id);
  await click('#workspace-artifacts'); await until('document.querySelector(".artifact-image-tools")', 'tools');
  await read('document.querySelector(".artifact-image-tools").open=true');
  const panel = '.local-image-edit'; await until(`document.querySelector('${panel} fieldset:not(:disabled)')`, 'edit form');
  await clickText(`${panel} button`, 'Choose saved reference');
  await until(`document.querySelector('${panel} .project-image-reference-picker')?.textContent.includes('Green source')`, 'reference list');
  assert.equal(await read(`document.querySelector('${panel} .project-image-reference-picker').textContent.includes('Foreign source')`), false);
  await clickText(`${panel} .project-image-reference-picker button`, 'Use Green source');
  await until(`document.querySelector('${panel} .local-image-edit-source')?.naturalWidth === 256`, 'verified preview');
  assert.equal(await read(`document.querySelector('${panel} button[type=submit]').disabled`), true); assert.equal(calls.length, 0);
  await read(`(() => {const e=document.querySelector('${panel} textarea');e.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'Synthetic reference edit');e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until(`document.querySelector('${panel} textarea')?.value === 'Synthetic reference edit'`, 'prompt');
  await read(`(() => {for(const e of [...document.querySelectorAll('${panel} input[type=number]')].slice(0,2)){Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'256');e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));}})()`);
  await click(`${panel} input[type=checkbox]`); await click(`${panel} button[type=submit]`);
  await until(`document.querySelector('${panel} .local-image-edit-result img')?.naturalWidth === 256`, 'edit result');
  assert.equal(calls.length, 1); assert.equal(calls[0]!.save_images, false);
  const initImages = calls[0]!.init_images as string[]; assert.equal(initImages.length, 1);
  assert.equal(createHash('sha256').update(Buffer.from(initImages[0]!, 'base64')).digest('hex'), image.asset.sha256);
  await clickText(`${panel} button`, 'Discard image'); await click(`${panel} input[type=checkbox]`); await click(`${panel} button[type=submit]`);
  for (let i = 0; i < 300 && calls.length < 2; i++) await delay(100);
  assert.equal(calls.length, 2); await clickText(`${panel} button`, 'Cancel editing');
  await until(`[...document.querySelectorAll('${panel} [role=status]')].some(e=>e.textContent.includes('Stopped waiting for editing'))`, 'cancel');
  await switchProject(other.id); await until(`!document.querySelector('${panel} .local-image-edit-source')`, 'clear on navigation');
  await clickText(`${panel} button`, 'Choose saved reference');
  await until(`document.querySelector('${panel} .project-image-reference-picker')?.textContent.includes('Foreign source')`, 'other project list');
  assert.equal(await read(`document.querySelector('${panel} .project-image-reference-picker').textContent.includes('Green source')`), false);
  assert.equal(approvals, 2);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, fixtureRequests: calls.length, liveInference: false,
    checksumVerified: true, consent: true, cancellation: true, navigationClearsReference: true, projectIsolation: true }));
} catch (error) { failure = error; }
finally {
  if (previous === undefined) delete process.env.ECHA_LOCAL_IMAGE_GENERATION_URL; else process.env.ECHA_LOCAL_IMAGE_GENERATION_URL = previous;
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); registry?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  if (fixture) try { fixture.closeAllConnections(); const f = fixture; await new Promise<void>((ok, fail) => f.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
