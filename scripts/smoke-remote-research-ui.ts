import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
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

// No external fetch occurs. Only source ingestion is replaced with a local fixture.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-research-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined;
let server: ReturnType<typeof serve> | undefined, browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined, failure: unknown;
let stage = 'fixture', fixtureCalls = 0;
try {
  store = new Store(join(directory, 'echa.db'));
  const project = store.createProject('Research smoke'), other = store.createProject('Private project');
  const policy = store.getProjectPrivacyPolicy(project.id)!;
  store.setProjectPrivacyPolicy(project.id, policy.revision, 'cloud-assisted');
  const privatePolicy = store.getProjectPrivacyPolicy(other.id)!;
  store.setProjectPrivacyPolicy(other.id, privatePolicy.revision, 'local-only');
  const sources = new RemoteResearchStore(store);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app, db = store;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const path = new URL(request.url).pathname;
    if (request.method !== 'POST' || path !== `/v1/projects/${project.id}/research/sources`) return api.fetch(request);
    // The fixture checks the same bearer token and consent before writing to the real store.
    if (request.headers.get('authorization') !== `Bearer ${token}`) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
    const body = await request.json() as { url: string; consent: boolean };
    const current = db.getProjectPrivacyPolicy(project.id)!;
    if (!body.consent || current.privacy !== 'cloud-assisted' || body.url !== 'https://example.org/report')
      return Response.json({ error: 'FIXTURE_REJECTED' }, { status: 403 });
    fixtureCalls++;
    const text = 'A synthetic research report about bicycle infrastructure.';
    const source = sources.save(project.id, { url: body.url, title: 'Synthetic research report', text,
      sha256: createHash('sha256').update(text).digest('hex'), fetchedAt: new Date().toISOString(), modifiedAt: null, excerpts: [text] }, current.revision);
    return Response.json({ source }, { status: 201 });
  } });
  const localServer = server;
  if (!localServer.address()) await new Promise<void>((ok, fail) => { localServer.once('listening', ok); localServer.once('error', fail); });
  const address = localServer.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin, undefined, request =>
    ['Fetch', 'XHR'].includes(String(request.resourceType)) && (request.method === 'GET' ||
      (request.method === 'POST' && request.url === `${origin}/v1/projects/${project.id}/research/sources`) ||
      (request.method === 'DELETE' && request.url.startsWith(`${origin}/v1/projects/${project.id}/research/sources/`))));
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
  await selectProject(project.id);
  await click('#workspace-projects');
  stage = 'review';
  await until("!!document.querySelector('#remote-research-url') && !document.querySelector('#remote-research-url').disabled", 'allowed source input');
  await read("document.querySelector('#remote-research-url').focus()");
  await client.send('Input.insertText', { text: 'https://example.org/report' }, session);
  await clickText('Review source');
  await until("!!document.querySelector('[aria-label=\"Confirm remote fetch\"]')", 'review');
  assert.equal(fixtureCalls, 0);
  await clickText('Cancel review');
  assert.equal(fixtureCalls, 0);
  await clickText('Review source');
  await clickText('Confirm fetch and save');
  stage = 'save';
  await until("document.querySelector('[aria-label=\"Saved remote research sources\"]')?.textContent.includes('Synthetic research report')", 'saved source');
  assert.equal(fixtureCalls, 1);
  assert.equal(sources.list(project.id).length, 1);
  stage = 'isolation';
  // The project selector is shown in personal workspace views.
  await click('#workspace-home');
  await until("!!document.querySelector('#project-context-select')", 'project selector');
  await selectProject(other.id);
  await click('#workspace-projects');
  await until("document.querySelector('[aria-labelledby=remote-research-title]')?.textContent.includes('Remote fetching requires cloud-assisted')", 'private project');
  assert.equal(await read("document.querySelector('#remote-research-url').disabled"), true);
  assert.equal(sources.list(other.id).length, 0);
  await click('#workspace-home');
  await until("!!document.querySelector('#project-context-select')", 'project selector');
  await selectProject(project.id);
  await click('#workspace-projects');
  await until(`!!(${button('Remove source')})`, 'source restored');
  stage = 'remove';
  await clickText('Remove source'); await clickText('Confirm removal');
  await until("document.querySelector('[aria-labelledby=remote-research-title]')?.textContent.includes('No remote sources saved')", 'source removed');
  assert.equal(sources.list(project.id).length, 0);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, controlledIngestion: true,
    externalFetch: false, reviewAndConsent: true, realStorageAndRemoval: true, projectIsolation: true }));
} catch (error) { failure = new Error(`Remote research UI smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error }); }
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
