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
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { Store } from '../src/storage.js';

const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-search-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined;
let server: ReturnType<typeof serve> | undefined, fixture: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined, failure: unknown;
let stage = 'fixture', searches = 0;
try {
  fixture = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/search') return new Response(null, { status: 404 });
    const form = new URLSearchParams(await request.text());
    assert.equal(form.get('q'), 'bicycle infrastructure');
    assert.equal(form.get('format'), 'json');
    searches++;
    return Response.json({ results: [{ url: 'https://example.org/report', title: 'Bicycle report',
      content: 'Synthetic source for bicycle infrastructure.', engines: ['fixture'] }] });
  } });
  const fixtureServer = fixture;
  if (!fixtureServer.address()) await new Promise<void>((ok, fail) => { fixtureServer.once('listening', ok); fixtureServer.once('error', fail); });
  const fixtureAddress = fixtureServer.address();
  assert.ok(fixtureAddress && typeof fixtureAddress !== 'string');
  process.env.ECHA_SEARXNG_ORIGIN = `http://127.0.0.1:${fixtureAddress.port}`;
  store = new Store(join(directory, 'echa.db'));
  const project = store.createProject('Search smoke'), other = store.createProject('Private project');
  const policy = store.getProjectPrivacyPolicy(other.id)!;
  store.setProjectPrivacyPolicy(other.id, policy.revision, 'local-only');
  const cloud = store.getProjectPrivacyPolicy(project.id)!;
  store.setProjectPrivacyPolicy(project.id, cloud.revision, 'cloud-assisted');
  const sources = new RemoteResearchStore(store), token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const localServer = server;
  if (!localServer.address()) await new Promise<void>((ok, fail) => { localServer.once('listening', ok); localServer.once('error', fail); });
  const address = localServer.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin, undefined, request =>
    ['Fetch', 'XHR'].includes(String(request.resourceType)) && (request.method === 'GET' ||
      (request.method === 'POST' && request.url === `${origin}/v1/projects/${project.id}/research/search`)));
  const client = browser.client, session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) { if (await read<boolean>(expression)) return; await delay(150); }
    throw new Error(`Timed out waiting for ${label}`);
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
  stage = 'unlock';
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("!!document.querySelector('#project-context-select') && !!document.querySelector('#workspace-projects')", 'navigation');
  await selectProject(project.id); await click('#workspace-projects');
  stage = 'review search';
  await until("!!document.querySelector('#research-search-query') && !document.querySelector('#research-search-query').disabled", 'configured search');
  await read("document.querySelector('#research-search-query').focus()");
  await client.send('Input.insertText', { text: 'bicycle infrastructure' }, session);
  await clickText('Review search');
  await until("!!document.querySelector('[aria-label=\"Confirm research search\"]')", 'consent');
  assert.equal(searches, 0);
  await clickText('Cancel search review'); assert.equal(searches, 0);
  await clickText('Review search'); await clickText('Confirm search');
  stage = 'results';
  await until("document.querySelector('[aria-label=\"Research search results\"]')?.textContent.includes('Bicycle report')", 'results');
  assert.equal(searches, 1);
  // Select the result specifically, since the manual source form also has a Review source button.
  await click('[aria-label="Research search results"] button');
  await until("!!document.querySelector('[aria-label=\"Confirm remote fetch\"]')", 'source review');
  assert.equal(sources.list(project.id).length, 0);
  await clickText('Cancel review');
  stage = 'privacy';
  await click('#workspace-home');
  await until("!!document.querySelector('#project-context-select')", 'project selector');
  await selectProject(other.id); await click('#workspace-projects');
  await until("!!document.querySelector('#research-search-query') && document.querySelector('#research-search-query').disabled", 'private search disabled');
  assert.equal(await read("document.querySelectorAll('[aria-label=\"Research search results\"] li').length"), 0);
  assert.equal(searches, 1);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realEchaApi: true,
    loopbackSearxFixture: true, externalSearch: false, explicitConsent: true, resultReviewWithoutFetch: true, projectIsolation: true }));
} catch (error) { failure = new Error(`Search UI smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error }); }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  for (const s of [server, fixture]) if (s) try {
    if ('closeAllConnections' in s) s.closeAllConnections();
    await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok()));
  } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) { if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`); else failure = new AggregateError(errors, 'Isolated cleanup failed'); }
}
if (failure) throw failure;
