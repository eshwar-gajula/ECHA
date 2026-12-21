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

// Production assets and real Edge, with a synthetic loopback image generator.
const directory = await mkdtemp(join(tmpdir(), 'echa-project-image-ui-'));
const previous = process.env.ECHA_LOCAL_IMAGE_GENERATION_URL;
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined, fixture: Server | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let registry: ModelRegistry | undefined, failure: unknown;
try {
  const executable = discoverBrowserExecutable(); assert.ok(executable);
  for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
  const canvas = createCanvas(256, 256), context = canvas.getContext('2d');
  context.fillStyle = '#3675a9'; context.fillRect(0, 0, 256, 256);
  const png = canvas.toBuffer('image/png'); let generations = 0;
  fixture = createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== '/sdapi/v1/txt2img') { response.writeHead(404).end(); return; }
    generations++; request.resume(); response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ images: [png.toString('base64')] }));
  });
  await new Promise<void>((ok, fail) => { fixture!.once('error', fail); fixture!.listen(0, '127.0.0.1', ok); });
  const endpoint = fixture.address(); assert.ok(endpoint && typeof endpoint !== 'string');
  process.env.ECHA_LOCAL_IMAGE_GENERATION_URL = `http://127.0.0.1:${endpoint.port}`;
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Image library fixture'), other = store.createProject('Other project');
  const token = randomBytes(32).toString('hex'); registry = new ModelRegistry([]);
  app = createApi(store, token, registry, process.env.ECHA_SMOKE_WEB_DIR ?? resolve('web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin + '/', undefined, req => typeof req.url === 'string' &&
    req.url.startsWith(origin + '/v1/') && ['POST', 'PUT', 'DELETE'].includes(String(req.method)));
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error('Timed out: ' + label + ' ' + JSON.stringify(await read('([...document.querySelectorAll("[role=alert]")].map(e=>e.textContent))')));
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return false;e.click();return true})()`), true);
  }
  async function clickText(selector: string, text: string) {
    assert.equal(await read<boolean>(`(() => {const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(x=>x.textContent.includes(${JSON.stringify(text)}));if(!e||e.disabled)return false;e.click();return true})()`), true);
  }
  async function unlock() {
    await until('document.querySelector("#api-token")', 'unlock');
    await read('document.querySelector("#api-token").focus()'); await client.send('Input.insertText', { text: token }, session);
    await click('.unlock-card button');
    await until('document.querySelector("#project-context-select")?.options.length >= 2', 'projects loaded');
    if (await read<string>('document.querySelector("#project-context-select").value') !== project.id) await switchProject(project.id);
    await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(project.id)}`, 'project');
    await click('#workspace-artifacts');
    await until('document.querySelector(".project-image-library")', 'image library');
  }
  async function openLibrary() {
    await read(`(() => {const e=[...document.querySelectorAll('details')].find(e=>e.querySelector('summary')?.textContent==='Saved project images');if(e)e.open=true})()`);
  }
  async function switchProject(id: string) {
    await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(id)});e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(id)}`, 'project switch');
  }
  await unlock();
  await read(`(() => {const e=[...document.querySelectorAll('details')].find(e=>e.querySelector('summary')?.textContent==='Local image tools');e.open=true})()`);
  const panel = '.local-image-generation';
  await until(`document.querySelector('${panel} fieldset:not(:disabled)')`, 'local generation');
  await read("document.querySelector('#local-image-prompt').focus()"); await client.send('Input.insertText', { text: 'Synthetic image library fixture' }, session);
  await read(`(() => {for(const id of ['local-image-width','local-image-height']){const e=document.getElementById(id);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'256');e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));}})()`);
  await click(`${panel} input[type=checkbox]`); await click(`${panel} button[type=submit]`);
  await until(`document.querySelector('${panel} img')?.naturalWidth === 256`, 'review generated image');
  const titleInput = `${panel} .project-image-save input`;
  await read(`document.querySelector(${JSON.stringify(titleInput)}).focus()`); await client.send('Input.insertText', { text: 'Reviewed blue square' }, session);
  await click(`${panel} .project-image-save button[type=submit]`);
  await until(`document.querySelector('${panel} .project-image-save')?.textContent.includes('Image saved')`, 'save reviewed image');
  assert.equal(generations, 1);
  assert.equal(Number(store.db.prepare('SELECT count(*) AS n FROM project_image_assets WHERE project_id=?').get(project.id)?.n), 1);
  await client.send('Page.reload', {}, session); await unlock(); await openLibrary();
  await until(`document.querySelector('.project-image-library')?.textContent.includes('Reviewed blue square')`, 'persisted image');
  await clickText('.project-image-library button', 'Reviewed blue square');
  await until(`document.querySelector('.project-image-library img')?.naturalWidth === 256`, 'reopened PNG');
  await switchProject(other.id); await openLibrary();
  await until(`document.querySelector('.project-image-library')?.textContent.includes('No saved images yet')`, 'isolated project');
  assert.equal(await read(`document.querySelector('.project-image-library')?.textContent.includes('Reviewed blue square')`), false);
  await switchProject(project.id); await openLibrary();
  await until(`document.querySelector('.project-image-library')?.textContent.includes('Reviewed blue square')`, 'original project');
  await clickText('.project-image-library button', 'Reviewed blue square');
  await until(`document.querySelector('.project-image-library img')?.naturalWidth === 256`, 'preview');
  await clickText('.project-image-library button', 'Delete image'); await clickText('.project-image-library button', 'Confirm deletion');
  await until(`document.querySelector('.project-image-library')?.textContent.includes('Image deleted')`, 'deleted');
  assert.equal(Number(store.db.prepare('SELECT count(*) AS n FROM project_image_assets WHERE project_id=?').get(project.id)?.n), 0);
  assert.equal(generations, 1);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, fixtureGenerations: generations,
    liveInference: false, reviewedSave: true, reloadPreview: true, projectIsolation: true, delete: true }));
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
