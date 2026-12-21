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

// The source image is generated in the isolated browser. No user files are read.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-image-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Image conversion fixture');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  let status: number | undefined;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const response = await api.fetch(request);
    if (new URL(request.url).pathname.endsWith('/images/transform')) status = response.status;
    return response;
  } });
  const s = server;
  if (!s.address()) await new Promise<void>((ok, fail) => { s.once('listening', ok); s.once('error', fail); });
  const address = s.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  let approvals = 0;
  page = await createPage(browser.client, origin + '/', undefined, request => {
    if (approvals || request.method !== 'POST' || request.contentType !== 'image/png' || typeof request.url !== 'string') return false;
    const url = new URL(request.url);
    if (url.origin !== origin || url.pathname !== `/v1/projects/${project.id}/images/transform` ||
        url.search !== '?format=jpeg&width=6&height=4&quality=90') return false;
    approvals++;
    return true;
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 250; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    const state = await read(`({text: document.querySelector('.local-image-transform')?.textContent,
      inputs: [...document.querySelectorAll('.local-image-transform input, .local-image-transform select')].map(x=>({type:x.type,value:x.type==='file'?x.files?.length:x.value,checked:x.checked,disabled:x.disabled})),
      alerts: [...document.querySelectorAll('.local-image-transform [role=alert]')].map(x=>x.textContent)})`);
    throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(state)}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const x=document.querySelector(${JSON.stringify(selector)}); if (!x) return false; x.focus(); x.click(); return true; })()`), true);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("document.querySelector('#workspace-artifacts')", 'artifact navigation');
  await click('#workspace-artifacts');
  await until("document.querySelector('.artifact-image-tools')", 'image tools disclosure');
  await read("document.querySelector('.artifact-image-tools').open = true");
  await until("document.querySelector('.local-image-transform input[type=file]')", 'converter');
  // A single seeded project is selected automatically.
  await until(`!document.querySelector('.local-image-transform fieldset').disabled`, 'enabled converter');
  assert.equal(await read("document.querySelector('.local-image-consent input').checked"), false);
  await read(`(async () => {
    const canvas=document.createElement('canvas'); canvas.width=12; canvas.height=8;
    const ctx=canvas.getContext('2d'); ctx.fillStyle='#dd2211'; ctx.fillRect(0,0,6,8);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    const transfer=new DataTransfer(); transfer.items.add(new File([blob],'fixture.png',{type:'image/png'}));
    const input=document.querySelector('.local-image-transform input[type=file]');
    input.files=transfer.files; input.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await until("document.querySelector('.local-image-name')?.textContent.includes('fixture.png')", 'file selected');
  await read(`(() => {
    const section=document.querySelector('.local-image-transform');
    const change=(el,value)=>{const p=el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(p,'value').set.call(el,value); el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true}));};
    change(section.querySelector('select'),'jpeg');
    const dims=section.querySelectorAll('.local-image-dimensions input'); change(dims[0],'6'); change(dims[1],'4');
  })()`);
  await until("document.querySelector('.local-image-transform select').value === 'jpeg'", 'JPEG selected');
  assert.equal(await read("document.querySelector('.local-image-consent input').checked"), false);
  await click('.local-image-consent input');
  await until("document.querySelector('.local-image-consent input').checked", 'consent');
  await read(`(() => {
    const create=URL.createObjectURL.bind(URL);
    URL.createObjectURL=blob=>{window.__imageBlob=blob; return create(blob);};
    })()`);
  await read("[...document.querySelectorAll('.local-image-transform button')].find(x=>x.textContent.includes('Convert image')).click()");
  await until("document.querySelector('.local-image-result a')", 'converted image');
  assert.equal(status, 200);
  const decoded = await read<{ type: string; width: number; height: number; name: string }>(`(async () => {
    const a=document.querySelector('.local-image-result a'); const blob=window.__imageBlob;
    const image=await createImageBitmap(blob); const result={type:blob.type,width:image.width,height:image.height,name:a.download};
    image.close(); return result;
  })()`);
  assert.deepEqual(decoded, { type: 'image/jpeg', width: 6, height: 4, name: 'fixture.jpg' });
  assert.equal(approvals, 1);
  assert.equal(await read("document.querySelector('.local-image-consent input').checked"), false);
  assert.equal(await read("[...document.querySelectorAll('.local-image-transform button')].find(x=>x.textContent.includes('Discard result')).click(); true"), true);
  await until("!document.querySelector('.local-image-result a')", 'result discarded');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    source: 'synthetic PNG', output: decoded, explicitConsent: true, resultDiscarded: true,
    limitation: 'Browser-generated fixture; no user image or physical device used.' }));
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
