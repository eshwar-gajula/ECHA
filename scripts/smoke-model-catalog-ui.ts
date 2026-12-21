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
import { ModelCatalogHistory } from '../src/model-catalog-history.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

// Production UI with a controlled discovery provider. No model inference is performed.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-model-catalog-ui-'));
let store: Store | undefined, history: ModelCatalogHistory | undefined, registry: ModelRegistry | undefined;
let app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined, failure: unknown;
let stage = 'fixture', calls = 0, cloudCalls = 0, fail = false;
try {
  store = new Store(join(directory, 'echa.db'));
  store.createProject('Catalog smoke');
  history = new ModelCatalogHistory(join(directory, 'catalog.db'));
  registry = new ModelRegistry([
    { id: 'local-fixture', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1', modelCapabilities: { declared: { capabilities: ['chat', 'tools'] } } },
    { id: 'cloud-fixture', kind: 'cloud-gateway', baseUrl: 'https://example.test/v1', apiKey: 'fixture-secret' }
  ], (async (url: string | URL | Request) => {
    if (String(url).includes('example.test')) { cloudCalls++; throw new Error('Cloud discovery must not run'); }
    calls++;
    if (fail) return new Response(null, { status: 401 });
    return Response.json({ data: calls === 1 ? [{ id: 'declared' }, { id: 'reported', capabilities: ['chat'] }] : [{ id: 'declared' }] });
  }) as typeof fetch, { catalogHistory: history });
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const s = server;
  if (!s.address()) await new Promise<void>((ok, reject) => { s.once('listening', ok); s.once('error', reject); });
  const address = s.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `${origin}/`, undefined, request =>
    ['Fetch', 'XHR'].includes(String(request.resourceType)) && request.method === 'GET');
  const client = browser.client, session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) { if (await read<boolean>(expression)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const x = document.querySelector(${JSON.stringify(selector)}); if (!x || x.disabled) return false; x.click(); return true; })()`), true);
  }
  stage = 'unlock';
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("!!document.querySelector('#workspace-settings')", 'navigation');
  await click('#workspace-settings');
  await until("document.querySelector('.model-catalog-details')?.textContent.includes('Operator-declared')", 'provenance');
  assert.equal(cloudCalls, 0);
  stage = 'refresh';
  await read("document.querySelector('.model-catalog-details details').open = true");
  await until("document.querySelector('.catalog-health-details')?.textContent.includes('Last checked')", 'health');
  const previousCalls = calls;
  await click('#model-heading + button');
  await until("document.querySelector('.catalog-health-details')?.textContent.includes('Models removed since previous successful check')", 'removed model count');
  assert.ok(calls > previousCalls, 'refresh must probe the provider');
  stage = 'failure';
  fail = true;
  await click('#model-heading + button');
  await until("document.querySelector('.catalog-health-details')?.textContent.includes('Authentication required')", 'failed health');
  assert.equal(cloudCalls, 0);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, controlledDiscovery: true,
    provenance: true, explicitRefresh: true, removalAndFailureHistory: true, localOnlyPrivacy: true, inference: false }));
} catch (error) { failure = new Error(`Model catalog UI smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error }); }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, reject) => s.close(error => error ? reject(error) : ok())); } catch (error) { errors.push(error); }
  try { registry?.dispose(); history?.close(); store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) { if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`); else failure = new AggregateError(errors, 'Isolated cleanup failed'); }
}
if (failure) throw failure;
