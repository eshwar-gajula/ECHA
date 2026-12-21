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
const directory = await mkdtemp(join(tmpdir(), 'echa-diagram-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Diagram fixture'), token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app, statuses: number[] = [];
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const response = await api.fetch(request);
    if (new URL(request.url).pathname.endsWith('/artifacts/diagrams/export.svg')) statuses.push(response.status);
    return response;
  } });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  let approvals = 0;
  const expected = { title: 'Review flow', nodes: [{ id: 'n1', label: 'Start' }, { id: 'n2', label: 'Review' }, { id: 'n3', label: 'Done' }],
    edges: [{ from: 'n1', to: 'n2', label: 'Submit' }, { from: 'n2', to: 'n3' }] };
  page = await createPage(browser.client, origin + '/', undefined, request => {
    if (approvals || request.method !== 'POST' || request.contentType !== 'application/json' ||
        typeof request.url !== 'string' || typeof request.postData !== 'string') return false;
    const url = new URL(request.url);
    if (url.origin !== origin || url.pathname !== `/v1/projects/${project.id}/artifacts/diagrams/export.svg` || url.search) return false;
    try { if (JSON.stringify(JSON.parse(request.postData)) !== JSON.stringify(expected)) return false; }
    catch { return false; }
    approvals++; return true;
  });
  const client = browser.client, session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 250; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const el=document.querySelector(${JSON.stringify(selector)});if(!el || el.disabled)return false;el.focus();el.click();return true})()`), true);
  }
  async function button(label: string) {
    assert.equal(await read<boolean>(`(() => {const b=[...document.querySelectorAll('.artifact-diagram button')].find(x=>x.textContent===${JSON.stringify(label)});if(!b || b.disabled)return false;b.click();return true})()`), true);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("document.querySelector('#workspace-artifacts')", 'artifact navigation');
  await click('#workspace-artifacts');
  await until("document.querySelector('.artifact-diagram')", 'diagram panel');
  await read("[...document.querySelectorAll('details')].find(x=>x.querySelector('summary')?.textContent==='Diagram authoring').open=true");
  await button('Render diagram');
  await until("document.querySelector('.artifact-diagram [role=alert]')", 'invalid draft alert');
  assert.equal(approvals, 0); assert.deepEqual(statuses, []);
  await button('Add node');
  await read(`(() => {
    const panel=document.querySelector('.artifact-diagram');
    const change=(el,value)=>{const proto=el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};
    const field=label=>[...panel.querySelectorAll('label')].find(x=>x.textContent.trim()===label)?.querySelector('input');
    change(field('Diagram title'),'Review flow');change(field('Node 1 label'),'Start');change(field('Node 2 label'),'Review');change(field('Node 3 label'),'Done');
  })()`);
  await button('Add connection'); await button('Add connection');
  await read(`(() => {
    const connections=[...document.querySelectorAll('.artifact-diagram fieldset')].filter(x=>/^Connection [12]$/.test(x.querySelector('legend')?.textContent));
    const change=(el,value)=>{const proto=el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};
    change(connections[0].querySelectorAll('select')[0],'n1');change(connections[0].querySelectorAll('select')[1],'n2');
    change(connections[0].querySelector('input'),'Submit');
    change(connections[1].querySelectorAll('select')[0],'n2');change(connections[1].querySelectorAll('select')[1],'n3');
  })()`);
  await button('Render diagram');
  await until("document.querySelector('.artifact-diagram-preview img')?.naturalWidth === 960", 'SVG preview');
  assert.equal(await read("document.querySelector('.artifact-diagram-preview img').naturalHeight"), 720);
  assert.equal(await read("document.querySelector('.artifact-diagram-preview a').download"), 'echa-diagram.svg');
  assert.equal(approvals, 1); assert.deepEqual(statuses, [200]);
  await button('Discard diagram');
  await until("!document.querySelector('.artifact-diagram-preview')", 'discard');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    invalidDraftBlocked: true, nodes: 3, edges: 2, scopedApprovals: approvals, rendered: '960x720 SVG', downloadLink: true, discarded: true, statuses }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try {
    if ('closeAllConnections' in server) server.closeAllConnections();
    const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok()));
  } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) {
    if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`);
    else failure = new AggregateError(errors, 'Isolated cleanup failed');
  }
}
if (failure) throw failure;
