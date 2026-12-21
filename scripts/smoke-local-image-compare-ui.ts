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

const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-image-compare-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Image comparison fixture');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app, statuses: number[] = [];
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const response = await api.fetch(request);
    if (new URL(request.url).pathname.endsWith('/images/compare')) statuses.push(response.status);
    return response;
  } });
  const s = server;
  if (!s.address()) await new Promise<void>((ok, fail) => { s.once('listening', ok); s.once('error', fail); });
  const address = s.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  let approvals = 0;
  page = await createPage(browser.client, origin + '/', undefined, request => {
    if (approvals >= 2 || request.method !== 'POST' || typeof request.url !== 'string') return false;
    const url = new URL(request.url);
    if (url.origin !== origin || url.pathname !== `/v1/projects/${project.id}/images/compare` || url.search) return false;
    approvals++; return true;
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 250; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    const text = await read("document.querySelector('[aria-labelledby=local-image-compare-title]')?.textContent");
    throw new Error(`Timed out waiting for ${label}: ${String(text)}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const el=document.querySelector(${JSON.stringify(selector)});if(!el)return false;el.focus();el.click();return true})()`), true);
  }
  const panel = '[aria-labelledby=local-image-compare-title]';
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("document.querySelector('#workspace-artifacts')", 'artifact navigation');
  await click('#workspace-artifacts');
  await until("document.querySelector('.artifact-image-tools')", 'image tools disclosure');
  await read("document.querySelector('.artifact-image-tools').open = true");
  await until(`document.querySelector(${JSON.stringify(panel + ' input[type=file]')})`, 'comparison panel');
  await until(`!document.querySelector(${JSON.stringify(panel + ' fieldset')}).disabled`, 'enabled comparison');
  await read(`(async () => {
    const panel=document.querySelector(${JSON.stringify(panel)});
    window.__imageFixtures={};
    window.__makeImage=async (name,width,color)=>{
      const canvas=document.createElement('canvas');canvas.width=width;canvas.height=4;
      const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,width,4);
      return new File([await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))],name,{type:'image/png'});
    };
    window.__selectImage=(index,file)=>{
      const input=panel.querySelectorAll('input[type=file]')[index];
      const transfer=new DataTransfer();transfer.items.add(file);input.files=transfer.files;
      input.dispatchEvent(new Event('change',{bubbles:true}));
    };
    const a=await window.__makeImage('black.png',4,'#000000'), b=await window.__makeImage('white.png',4,'#ffffff');
    window.__selectImage(0,a);window.__selectImage(1,b);
  })()`);
  await until(`document.querySelectorAll(${JSON.stringify(panel + ' .local-image-name')}).length === 2`, 'selected images');
  const checkboxes = panel + ' input[type=checkbox]';
  assert.equal(await read(`document.querySelectorAll(${JSON.stringify(checkboxes)})[1].checked`), false);
  assert.equal(approvals, 0);
  await read(`document.querySelectorAll(${JSON.stringify(checkboxes)})[0].click()`);
  await read(`document.querySelectorAll(${JSON.stringify(checkboxes)})[1].click()`);
  await read(`[...document.querySelectorAll(${JSON.stringify(panel + ' button')})].find(x=>x.textContent.includes('Compare images')).click()`);
  await until(`document.querySelector(${JSON.stringify(panel + ' .local-image-comparison-result img')})`, 'difference image');
  const metrics = await read<string>(`document.querySelector(${JSON.stringify(panel + ' .local-image-comparison-result')}).textContent`);
  assert.match(metrics, /16 changed/); assert.match(metrics, /100\.00%/); assert.match(metrics, /255 \/ 255/);
  const dimensions = await read<{ width: number; height: number }>(`(async()=>{
    const image=document.querySelector(${JSON.stringify(panel + ' .local-image-comparison-result img')});
    await image.decode();return {width:image.naturalWidth,height:image.naturalHeight};
  })()`);
  assert.deepEqual(dimensions, { width: 4, height: 4 });
  const review = panel + ' [aria-label="Inspect comparison images"]';
  await until(`document.querySelector(${JSON.stringify(review + ' select')})`, 'comparison review');
  assert.equal(await read(`document.querySelector(${JSON.stringify(review + ' select')}).value`), 'difference');
  await read(`(() => {const e=document.querySelector(${JSON.stringify(review + ' select')});e.focus();
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'first');e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until(`document.querySelector(${JSON.stringify(review + ' img[alt="Image 1 comparison preview"]')})`, 'first preview');
  await click(`${review} [aria-label="Zoom in"]`);
  await until(`document.querySelector(${JSON.stringify(review + ' [role=region]')})?.getAttribute('aria-label').includes('150%')`, 'zoomed preview');
  await read(`(() => {const e=document.querySelector(${JSON.stringify(review + ' select')});
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'second');e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until(`document.querySelector(${JSON.stringify(review + ' img[alt="Image 2 comparison preview"]')})`, 'second preview');
  await read(`[...document.querySelectorAll(${JSON.stringify(review + ' button')})].find(b=>b.textContent==='Reset zoom').click()`);
  await until(`document.querySelector(${JSON.stringify(review + ' [role=region]')})?.getAttribute('aria-label').includes('100%')`, 'reset zoom');
  assert.equal(await read(`document.querySelector(${JSON.stringify(review + ' [aria-label="Zoom out"]')}).disabled`), true);
  assert.equal(approvals, 1, 'Review controls do not send images again');
  assert.equal(await read(`document.querySelectorAll(${JSON.stringify(checkboxes)})[1].checked`), false);
  await read(`(async()=>window.__selectImage(1,await window.__makeImage('mismatch.png',3,'#ffffff')))()`);
  await until(`[...document.querySelectorAll(${JSON.stringify(panel + ' .local-image-name')})].some(x=>x.textContent.includes('mismatch.png'))`, 'mismatch selected');
  await read(`document.querySelectorAll(${JSON.stringify(checkboxes)})[1].click()`);
  await read(`[...document.querySelectorAll(${JSON.stringify(panel + ' button')})].find(x=>x.textContent.includes('Compare images')).click()`);
  await until(`document.querySelector(${JSON.stringify(panel + ' [role=alert]')})?.textContent.includes('same dimensions')`, 'dimension error');
  assert.deepEqual(statuses, [200, 422]); assert.equal(approvals, 2);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, statuses,
    metrics: '16 of 16 pixels changed', differenceDimensions: dimensions, explicitConsent: true, previewSelectionAndZoom: true,
    limitation: 'Browser-generated synthetic images only.' }));
} catch (error) { failure = error; }
finally {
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
  if (errors.length) {
    if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`);
    else failure = new AggregateError(errors, 'Isolated cleanup failed');
  }
}
if (failure) throw failure;
