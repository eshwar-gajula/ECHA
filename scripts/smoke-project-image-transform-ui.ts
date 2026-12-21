import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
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

// Production UI, real local conversion and persistence, isolated Edge and database.
const directory = await mkdtemp(join(tmpdir(), 'echa-image-transform-library-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let registry: ModelRegistry | undefined, failure: unknown, unblock: (() => void) | undefined;
try {
  const executable = discoverBrowserExecutable(); assert.ok(executable);
  for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Transform fixture'), other = store.createProject('Other project');
  const canvas = createCanvas(256, 256), context = canvas.getContext('2d');
  context.fillStyle = '#296c50'; context.fillRect(0, 0, 256, 256);
  const assets = new ProjectImageAssets(store.db), signal = new AbortController().signal;
  const source = await assets.save(project.id, 'Green source', canvas.toBuffer('image/png'), 'source', signal);
  await assets.save(other.id, 'Foreign source', canvas.toBuffer('image/png'), 'foreign', signal);
  const token = randomBytes(32).toString('hex'); registry = new ModelRegistry([]);
  app = createApi(store, token, registry, process.env.ECHA_SMOKE_WEB_DIR ?? resolve('web/dist'));
  const api = app; let conversions = 0, saves = 0;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const path = new URL(request.url).pathname;
    if (request.method === 'POST' && path.endsWith('/images/transform')) {
      assert.equal(path, `/v1/projects/${project.id}/images/transform`);
      assert.equal(createHash('sha256').update(Buffer.from(await request.clone().arrayBuffer())).digest('hex'), source.asset.sha256);
      conversions++;
      if (conversions === 2) await new Promise<void>(resolve => { unblock = resolve; });
    }
    if (request.method === 'POST' && path.endsWith('/image-assets')) { assert.equal(path, `/v1/projects/${project.id}/image-assets`); saves++; }
    return api.fetch(request);
  } });
  const local = server; if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`; browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin + '/', undefined, request => typeof request.url === 'string' &&
    request.url.startsWith(origin + `/v1/projects/${project.id}/`) && ['POST', 'PUT', 'DELETE'].includes(String(request.method)));
  const client = browser.client, session = page.sessionId, read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error('Timed out: ' + label + ' ' + JSON.stringify(await read('([...document.querySelectorAll("[role=alert]")].map(e=>e.textContent))')));
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return false;e.click();return true})()`), true);
  }
  async function clickText(selector: string, label: string) {
    assert.equal(await read<boolean>(`(() => {const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(x=>x.textContent.includes(${JSON.stringify(label)}));if(!e||e.disabled)return false;e.click();return true})()`), true);
  }
  async function switchProject(id: string) {
    await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(id)});e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(id)}`, 'project switch');
  }
  await until('document.querySelector("#api-token")', 'unlock');
  await read('document.querySelector("#api-token").focus()'); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button'); await until('document.querySelector("#project-context-select")?.options.length >= 2', 'projects');
  if (await read<string>('document.querySelector("#project-context-select").value') !== project.id) await switchProject(project.id);
  await click('#workspace-artifacts'); await until('document.querySelector(".local-image-transform")', 'converter');
  await read('document.querySelector(".artifact-image-tools").open=true');
  const panel = '.local-image-transform';
  await clickText(`${panel} button`, 'Choose saved reference');
  await until(`document.querySelector('${panel} .project-image-reference-picker')?.textContent.includes('Green source')`, 'source list');
  assert.equal(await read(`document.querySelector('${panel} .project-image-reference-picker').textContent.includes('Foreign source')`), false);
  await clickText(`${panel} .project-image-reference-picker button`, 'Use Green source');
  await until(`document.querySelector('${panel} img[alt="Selected source image preview"]')?.naturalWidth === 256`, 'source preview');
  assert.equal(await read(`document.querySelector('${panel} .local-image-consent input').checked`), false);
  assert.equal(conversions, 0);
  await click(`${panel} .local-image-consent input`); await clickText(`${panel} button`, 'Convert image');
  await until(`document.querySelector('${panel} img[alt="Converted image preview"]')?.naturalWidth === 256`, 'converted preview');
  assert.equal(conversions, 1); assert.equal(saves, 0);
  await read(`(() => {const e=document.querySelector('${panel} .project-image-save input');e.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'Converted green');e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await clickText(`${panel} .project-image-save button`, 'Save to project');
  await until(`document.querySelector('${panel} .project-image-save')?.textContent.includes('Image saved')`, 'save');
  assert.equal(saves, 1); assert.ok(assets.list(project.id).some(item => item.title === 'Converted green'));
  await clickText(`${panel} button`, 'Discard result'); await click(`${panel} .local-image-consent input`); await clickText(`${panel} button`, 'Convert image');
  for (let i = 0; i < 200 && conversions < 2; i++) await delay(100);
  assert.equal(conversions, 2); await clickText(`${panel} button`, 'Cancel'); unblock?.();
  await until(`document.querySelector('${panel}')?.textContent.includes('Stopped waiting for conversion')`, 'cancel');
  await switchProject(other.id); await until(`!document.querySelector('${panel} img')`, 'clear on navigation');
  await clickText(`${panel} button`, 'Choose saved reference');
  await until(`document.querySelector('${panel} .project-image-reference-picker')?.textContent.includes('Foreign source')`, 'other project');
  assert.equal(await read(`document.querySelector('${panel} .project-image-reference-picker').textContent.includes('Green source')`), false);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realLocalConversion: true,
    checksumVerified: true, consent: true, savedPng: true, cancelled: true, navigationClearsReference: true, projectIsolation: true }));
} catch (error) { failure = error; }
finally {
  unblock?.(); const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); registry?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
