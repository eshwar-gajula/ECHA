import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

const edge = discoverBrowserExecutable();
assert.ok(edge, 'Microsoft Edge is required');
await access(edge);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-png-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('PNG smoke fixture'), token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app, statuses: Array<{ path: string; status: number }> = [];
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const response = await api.fetch(request), path = new URL(request.url).pathname;
    if (/\/artifacts\/(charts|diagrams)\/export\.(svg|png)$/u.test(path)) statuses.push({ path: path.split('/').slice(-2).join('/'), status: response.status });
    return response;
  } });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(edge);
  const origin = `http://127.0.0.1:${address.port}`, allowed = new Set<string>();
  const expected = {
    charts: { type: 'bar', title: 'Revenue', labels: ['Jan', 'Feb'], series: [{ name: 'Sales', values: [10, 20] }] },
    diagrams: { title: 'Workflow', nodes: [{ id: 'n1', label: 'Start' }, { id: 'n2', label: 'End' }], edges: [{ from: 'n1', to: 'n2' }] }
  };
  page = await createPage(browser.client, origin + '/', undefined, request => {
    if (request.method !== 'POST' || request.contentType !== 'application/json' || typeof request.url !== 'string' || typeof request.postData !== 'string') return false;
    const url = new URL(request.url), match = /^\/v1\/projects\/([^/]+)\/artifacts\/(charts|diagrams)\/export\.(svg|png)$/u.exec(url.pathname);
    if (url.origin !== origin || url.search || !match || match[1] !== project.id) return false;
    const kind = match[2] as keyof typeof expected, key = `${kind}/${match[3]}`;
    try { if (allowed.has(key) || JSON.stringify(JSON.parse(request.postData)) !== JSON.stringify(expected[kind])) return false; }
    catch { return false; }
    allowed.add(key); return true;
  });
  const client = browser.client, session = page.sessionId;
  await client.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 250; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const el=document.querySelector(${JSON.stringify(selector)});if(!el || el.disabled)return false;el.focus();el.click();return true})()`), true);
  }
  async function button(kind: string, label: string) {
    assert.equal(await read<boolean>(`(() => {const b=[...document.querySelectorAll('.artifact-${kind} button')].find(x=>x.textContent===${JSON.stringify(label)});if(!b || b.disabled)return false;b.click();return true})()`), true);
  }
  async function fill(kind: string, values: Record<string, string>) {
    await read(`(() => { const panel=document.querySelector('.artifact-${kind}');
      for(const [label,value] of Object.entries(${JSON.stringify(values)})) {
        const el=[...panel.querySelectorAll('label')].find(x=>(x.querySelector('select')?x.firstChild?.textContent:x.textContent)?.trim()===label)?.querySelector('input,select');
        if(!el)throw Error('Missing field '+label);
        const proto=el instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);
        el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
      }
    })()`);
  }
  async function downloaded(name: string, height: number) {
    for (let i = 0; i < 250; i++) {
      try {
        const bytes = await readFile(join(directory, name));
        if (bytes.length < 24) { await delay(100); continue; }
        assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
        assert.equal(bytes.readUInt32BE(16), 960); assert.equal(bytes.readUInt32BE(20), height);
        return bytes.length;
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      await delay(100);
    }
    throw new Error(`Timed out waiting for ${name}`);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("document.querySelector('#workspace-artifacts')", 'artifacts navigation');
  await click('#workspace-artifacts');
  await until("document.querySelector('.artifact-chart') && document.querySelector('.artifact-diagram')", 'authoring panels');
  await read("[...document.querySelectorAll('details')].filter(x=>['Chart authoring','Diagram authoring'].includes(x.querySelector('summary')?.textContent)).forEach(x=>x.open=true)");
  await fill('chart', { 'Chart title': 'Revenue', 'Category 1': 'Jan', 'Category 2': 'Feb', 'Series name': 'Sales' });
  await fill('chart', { 'Jan value': '10', 'Feb value': '20' });
  await button('chart', 'Render chart');
  await until("document.querySelector('.artifact-chart-preview img')?.naturalWidth===960", 'chart SVG');
  await click('.artifact-chart-preview details summary');
  await until("document.querySelector('.artifact-chart-preview details')?.open", 'chart data table');
  const chartData = await read<{ caption: string; columns: string[]; rows: string[][] }>(`(() => {
    const table=document.querySelector('.artifact-chart-preview table');
    return {caption:table.caption.textContent,columns:[...table.querySelectorAll('thead th[scope=col]')].map(x=>x.textContent),
      rows:[...table.querySelectorAll('tbody tr')].map(row=>[...row.children].map(x=>x.textContent))};
  })()`);
  assert.match(chartData.caption, /Revenue/u);
  assert.deepEqual(chartData.columns, ['Category', 'Sales']);
  assert.deepEqual(chartData.rows, [['Jan', '10'], ['Feb', '20']]);
  assert.equal(await read("document.querySelectorAll('.artifact-chart-preview tbody th[scope=row]').length"), 2);
  await button('chart', 'Download PNG');
  const chartBytes = await downloaded('echa-chart.png', 540);
  await fill('diagram', { 'Diagram title': 'Workflow', 'Node 1 label': 'Start', 'Node 2 label': 'End' });
  await button('diagram', 'Add connection');
  await until("[...document.querySelectorAll('.artifact-diagram label')].some(x=>x.firstChild?.textContent?.trim()==='From node')", 'connection fields');
  await fill('diagram', { 'From node': 'n1', 'To node': 'n2' });
  await button('diagram', 'Render diagram');
  await until("document.querySelector('.artifact-diagram-preview img')?.naturalWidth===960", 'diagram SVG');
  await click('.artifact-diagram-preview details summary');
  await until("document.querySelector('.artifact-diagram-preview details')?.open", 'diagram text description');
  const diagramData = await read<{ nodes: string[]; edges: string[] }>(`(() => {
    const details=document.querySelector('.artifact-diagram-preview details');
    return {nodes:[...details.querySelectorAll('ul li')].map(x=>x.textContent),edges:[...details.querySelectorAll('ol li')].map(x=>x.textContent)};
  })()`);
  assert.deepEqual(diagramData.nodes, ['Start (n1)', 'End (n2)']);
  assert.deepEqual(diagramData.edges, ['Start (n1) to End (n2)']);
  await button('diagram', 'Download PNG');
  const diagramBytes = await downloaded('echa-diagram.png', 720);
  assert.equal(allowed.size, 4);
  assert.deepEqual(statuses.map(item => item.status), [200, 200, 200, 200]);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, accessibleAlternatives: { chartData, diagramData }, chart: { width: 960, height: 540, bytes: chartBytes }, diagram: { width: 960, height: 720, bytes: diagramBytes }, statuses }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
