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

assert.ok(process.argv.includes('--live'), 'Pass --live to use the local embedding model with synthetic memories');
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
process.env.ECHA_OLLAMA_EMBEDDING_URL ??= 'http://127.0.0.1:11411';
process.env.ECHA_OLLAMA_EMBEDDING_MODEL ??= 'nomic-embed-text:latest';
const directory = await mkdtemp(join(tmpdir(), 'echa-semantic-memory-ui-'));
process.env.ECHA_WORKSPACE_ROOT = directory;
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined;
let server: ReturnType<typeof serve> | undefined, browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined, failure: unknown;
let stage = 'fixture';
try {
  store = new Store(join(directory, 'echa.db'));
  const project = store.createProject('Semantic memory smoke'), other = store.createProject('Empty memory project');
  const bicycle = store.createMemory(project.id, 'Repair a flat bicycle tire by replacing the punctured inner tube.', 'manual');
  store.createMemory(project.id, 'Bake sourdough bread using flour, water, salt and fermented starter.', 'manual');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const localServer = server;
  if (!localServer.address()) await new Promise<void>((ok, fail) => { localServer.once('listening', ok); localServer.once('error', fail); });
  const address = localServer.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `${origin}/`, undefined, request =>
    ['Fetch', 'XHR'].includes(String(request.resourceType)) && (request.method === 'GET' ||
      (request.method === 'POST' && request.url === `${origin}/v1/projects/${project.id}/memories/semantic`)));
  const client = browser.client, session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string, timeout = 120_000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { if (await read<boolean>(expression)) return; await delay(150); }
    const state = await read(`({ alerts: [...document.querySelectorAll('[role=alert]')].map(x => x.textContent?.slice(0,120)), semantic: document.querySelector('[aria-labelledby=semantic-memory-title]')?.textContent?.slice(0,300) })`);
    throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(state)}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const x = document.querySelector(${JSON.stringify(selector)}); if (!x || x.disabled) return false; x.click(); return true; })()`), true);
  }
  const button = (label: string) => `[...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(label)})`;
  async function clickText(label: string) {
    assert.equal(await read<boolean>(`(() => { const x = ${button(label)}; if (!x || x.disabled) return false; x.click(); return true; })()`), true);
  }
  async function selectProject(id: string) {
    await read(`(() => { const x = document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(x,${JSON.stringify(id)}); x.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  }
  async function search(text: string) {
    await read("document.querySelector('#semantic-memory-query').focus(); document.querySelector('#semantic-memory-query').select()");
    await client.send('Input.insertText', { text }, session);
    await clickText('Search by meaning');
  }
  stage = 'unlock';
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("!!document.querySelector('#project-context-select') && !!document.querySelector('#workspace-memory')", 'navigation');
  await selectProject(project.id);
  await click('#workspace-memory');
  stage = 'build';
  await until(`!!(${button('Build semantic memory index')}) && !(${button('Build semantic memory index')}).disabled`, 'build control');
  await clickText('Build semantic memory index');
  await until("document.querySelector('[aria-labelledby=semantic-memory-title]')?.textContent.includes('Semantic index ready')", 'live index build');
  stage = 'search';
  await search('How do I fix a punctured bike wheel?');
  await until("!!document.querySelector('[aria-label=\"Semantic memory results\"] li')", 'live search');
  assert.equal(await read("document.querySelector('[aria-label=\"Semantic memory results\"] li .memory-content').textContent.includes('bicycle')"), true);
  stage = 'stale index';
  store.correctMemory(project.id, bicycle.id, bicycle.revision, 'Repair a bicycle wheel by replacing the inner tube.');
  await search('How do I fix a punctured bike wheel?');
  await until("document.querySelector('[aria-labelledby=semantic-memory-title] [role=alert]')?.textContent.includes('Rebuild')", 'stale index rejection');
  stage = 'project isolation';
  await selectProject(other.id);
  await until("document.querySelector('[aria-labelledby=semantic-memory-title]')?.textContent.includes('No semantic index yet')", 'empty project status');
  assert.equal(await read("document.querySelectorAll('[aria-label=\"Semantic memory results\"] li').length"), 0);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, liveLocalEmbedding: true,
    explicitBuild: true, semanticSearch: true, staleRejected: true, projectIsolation: true }));
} catch (error) { failure = new Error(`Semantic memory UI smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error }); }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) { if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`); else failure = new AggregateError(errors, 'Isolated cleanup failed'); }
}
if (failure) throw failure;
