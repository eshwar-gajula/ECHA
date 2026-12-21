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
const directory = await mkdtemp(join(tmpdir(), 'echa-chart-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Chart fixture');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app, statuses: number[] = [];
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const response = await api.fetch(request);
    if (new URL(request.url).pathname.endsWith('/artifacts/charts/export.svg')) statuses.push(response.status);
    return response;
  } });
  const s = server;
  if (!s.address()) await new Promise<void>((ok, fail) => { s.once('listening', ok); s.once('error', fail); });
  const address = s.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  let approvals = 0;
  page = await createPage(browser.client, origin + '/', undefined, request => {
    if (approvals || request.method !== 'POST' || request.contentType !== 'application/json' ||
        typeof request.url !== 'string' || typeof request.postData !== 'string') return false;
    const url = new URL(request.url);
    if (url.origin !== origin || url.pathname !== `/v1/projects/${project.id}/artifacts/charts/export.svg` || url.search) return false;
    try {
      const chart = JSON.parse(request.postData);
      if (JSON.stringify(chart) !== JSON.stringify({ type: 'line', title: 'Quarterly sales', labels: ['Q1', 'Q2'],
        series: [{ name: 'Revenue', values: [10, -5] }, { name: 'Costs', values: [3, 4] }] })) return false;
    } catch { return false; }
    approvals++; return true;
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 250; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const el=document.querySelector(${JSON.stringify(selector)});if(!el)return false;el.focus();el.click();return true})()`), true);
  }
  async function button(label: string) {
    assert.equal(await read<boolean>(`(() => {const b=[...document.querySelectorAll('.artifact-chart button')].find(x=>x.textContent===${JSON.stringify(label)});if(!b)return false;b.click();return true})()`), true);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("document.querySelector('#workspace-artifacts')", 'artifact navigation');
  await click('#workspace-artifacts');
  await until("document.querySelector('.artifact-chart')", 'chart panel');
  await read("[...document.querySelectorAll('details')].find(x=>x.querySelector('summary')?.textContent==='Chart authoring').open=true");
  await button('Render chart');
  await until("document.querySelector('.artifact-chart [role=alert]')", 'validation');
  assert.equal(approvals, 0);
  await read(`(() => {
    const panel=document.querySelector('.artifact-chart');
    const change=(el,value)=>{const proto=el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};
    const inputFor=label=>[...panel.querySelectorAll('label')].find(x=>x.textContent.trim()===label)?.querySelector('input');
    change(inputFor('Chart title'),'Quarterly sales');change(panel.querySelector('select'),'line');
    change(inputFor('Category 1'),'Q1');change(inputFor('Category 2'),'Q2');
    change(inputFor('Series name'),'Revenue');
  })()`);
  await button('Add series');
  await read(`(() => {
    const fields=[...document.querySelectorAll('.artifact-chart fieldset')].filter(x=>/^Series [12]$/.test(x.querySelector('legend')?.textContent));
    const change=(el,value)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);
      el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};
    change(fields[0].querySelectorAll('input')[1],'10');change(fields[0].querySelectorAll('input')[2],'-5');
    change(fields[1].querySelectorAll('input')[0],'Costs');change(fields[1].querySelectorAll('input')[1],'3');change(fields[1].querySelectorAll('input')[2],'4');
  })()`);
  await button('Render chart');
  await until("document.querySelector('.artifact-chart-preview img')?.naturalWidth === 960", 'SVG preview');
  assert.equal(await read("document.querySelector('.artifact-chart-preview a').download"), 'echa-chart.svg');
  assert.equal(await read("document.querySelector('.artifact-chart-preview img').naturalHeight"), 540);
  assert.equal(approvals, 1); assert.deepEqual(statuses, [200]);
  await button('Discard chart');
  await until("!document.querySelector('.artifact-chart-preview')", 'discard');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    invalidDraftBlocked: true, rendered: '960x540 SVG', series: 2, categories: 2, downloadLink: true, discarded: true, statuses }));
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
