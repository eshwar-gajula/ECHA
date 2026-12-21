import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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
const directory = await mkdtemp(join(tmpdir(), 'echa-dataset-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  const source = join(directory, 'synthetic.csv'), invalid = join(directory, 'invalid.txt');
  await writeFile(source, 'Name,Amount,Comment\r\nAlpha,10,ok\r\nBeta,20,=1+1\r\nGamma,,plain\r\n');
  await writeFile(invalid, 'not a dataset');
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Dataset fixture'), other = store.createProject('Other dataset fixture');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app, statuses: number[] = [], mutations: string[] = [];
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const url = new URL(request.url);
    if (request.method !== 'GET') {
      if (request.method !== 'POST' || url.pathname !== '/v1/projects/' + project.id + '/datasets/profile' || url.search !== '?format=csv') {
        mutations.push(url.pathname); return new Response(null, { status: 403 });
      }
      const response = await api.fetch(request); statuses.push(response.status); return response;
    }
    return api.fetch(request);
  } });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = 'http://127.0.0.1:' + address.port;
  let approvals = 0;
  page = await createPage(browser.client, origin + '/', undefined, request => {
    if (approvals || request.method !== 'POST' || request.contentType !== 'text/csv' || typeof request.url !== 'string') return false;
    const url = new URL(request.url);
    if (url.origin !== origin || url.pathname !== '/v1/projects/' + project.id + '/datasets/profile' || url.search !== '?format=csv') return false;
    approvals++; return true;
  });
  const client = browser.client, session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>('Boolean(' + expression + ')')) return; await delay(100); }
    throw new Error('Timed out waiting for ' + label);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>('(() => {const e=document.querySelector(' + JSON.stringify(selector) + ');if(!e || e.disabled)return false;e.focus();e.click();return true;})()'), true);
  }
  async function button(label: string) {
    assert.equal(await read<boolean>('(() => {const b=[...document.querySelectorAll(".local-dataset-profile button")].find(x=>x.textContent=== ' + JSON.stringify(label) + ');if(!b || b.disabled)return false;b.click();return true;})()'), true);
  }
  async function selectProject(id: string) {
    await read('(() => {const e=document.querySelector("#project-context-select");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(e,' + JSON.stringify(id) + ');e.dispatchEvent(new Event("change",{bubbles:true}));})()');
    await until('document.querySelector("#project-context-select")?.value === ' + JSON.stringify(id), 'project selection');
  }
  async function setFile(path: string) {
    const doc = await client.send('DOM.getDocument', {}, session);
    const input = await client.send('DOM.querySelector', { nodeId: (doc.root as { nodeId: number }).nodeId, selector: '.local-dataset-profile input[type=file]' }, session);
    assert.ok(input.nodeId);
    await client.send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [path] }, session);
  }
  await until('document.querySelector("#api-token")', 'unlock');
  await read('document.querySelector("#api-token").focus()'); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button'); await until('document.querySelector("#workspace-artifacts")', 'navigation');
  await selectProject(project.id); await click('#workspace-artifacts');
  await until('document.querySelector(".local-dataset-profile")', 'dataset workspace');
  await read('document.querySelector(".local-dataset-profile").closest("details").open=true');
  assert.equal(await read('document.querySelector(".local-dataset-profile input[type=checkbox]").checked'), false);
  await setFile(invalid);
  await until('document.querySelector(".local-dataset-profile [role=alert]")', 'invalid file error');
  assert.deepEqual(statuses, []); assert.equal(approvals, 0);
  await setFile(source);
  await until('document.querySelector(".local-dataset-profile")?.textContent.includes("synthetic.csv")', 'valid selection');
  assert.equal(await read('document.querySelector(".local-dataset-profile button[type=submit]").disabled'), true);
  assert.deepEqual(statuses, [], 'No upload before consent');
  await button('Preview dataset locally');
  await until('document.querySelector(".dataset-preview tbody tr")', 'local preview');
  const sample = await read<string[][]>('[...document.querySelectorAll(".dataset-preview tbody tr")].map(r=>[...r.cells].map(c=>c.textContent))');
  assert.deepEqual(sample, [['Alpha', '10', 'ok'], ['Beta', '20', '=1+1'], ['Gamma', '—', 'plain']]);
  assert.deepEqual(statuses, [], 'Local preview must not upload');
  assert.equal(approvals, 0);
  await button('Hide local preview');
  await until('!document.querySelector(".dataset-preview")', 'preview hidden');
  await click('.local-dataset-profile input[type=checkbox]'); await button('Profile dataset');
  await until('document.querySelector(".dataset-table-scroll table tbody tr")', 'real profile results');
  assert.deepEqual(statuses, [200]); assert.equal(approvals, 1);
  const rows = await read<string[][]>('[...document.querySelectorAll(".dataset-table-scroll tbody tr")].map(r=>[...r.cells].map(c=>c.textContent))');
  assert.deepEqual(rows, [
    ['Name', 'text', '3', '0', '0', '—'],
    ['Amount', 'number', '2', '1', '0', 'Count 2, min 10, max 20, mean 15'],
    ['Comment', 'text', '3', '0', '1', '—']
  ]);
  assert.equal(await read('document.querySelector(".dataset-table-scroll caption").textContent'), 'Column statistics');
  await button('Clear dataset');
  await until('!document.querySelector(".dataset-table-scroll") && !document.querySelector(".local-dataset-profile input[type=checkbox]").checked', 'clear');
  await selectProject(other.id);
  await until('document.querySelector(".local-dataset-profile") && !document.querySelector(".local-dataset-profile")?.textContent.includes("synthetic.csv")', 'scope cleanup');
  assert.deepEqual(mutations, []);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realProfile: true,
    scopedApprovals: approvals, statuses, explicitConsent: true, localPreviewWithoutUpload: true, invalidRejected: true, rows: rows.length, clearAndScopeCleanup: true }));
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
    if (failure) console.warn('Isolated cleanup reported ' + errors.length + ' error(s).');
    else failure = new AggregateError(errors, 'Isolated cleanup failed');
  }
}
if (failure) throw failure;
