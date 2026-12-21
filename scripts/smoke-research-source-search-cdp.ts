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
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { createHash } from 'node:crypto';

const executable = discoverBrowserExecutable(); assert.ok(executable);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-project-search-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const first = store.createProject('Research workspace'), second = store.createProject('Development workspace');
  const policy = store.setProjectPrivacyPolicy(first.id, 0, 'cloud-assisted'); assert.ok(policy);
  const sources = new RemoteResearchStore(store);
  function save(url: string, title: string, text: string) {
    sources.save(first.id, { url, title, text, excerpts: [text], sha256: createHash('sha256').update(text).digest('hex'),
      fetchedAt: new Date().toISOString(), modifiedAt: null, publishedAt: null, publicationBasis: 'unknown' }, policy!.revision);
  }
  save('https://nodejs.org/reference', 'Node reference', 'Saved Node reference passage.');
  save('https://example.org/guide', 'Browser guide', 'Saved browser guide passage.');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until("document.querySelector('#workspace-projects')", 'projects navigation');
  await read("document.querySelector('#workspace-projects').click()");
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(first.id)})`, 'project options');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(first.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until("document.querySelector('#research-source-search')", 'source search');
  await read("document.querySelector('#research-source-search').focus()");
  await client.send('Input.insertText', { text: 'browser guide' }, session);
  await until(`document.querySelector('.research-source-search p')?.textContent.includes('Showing 1 of 2') && document.querySelector('[aria-label="Saved remote research sources"]')?.textContent.includes('Browser guide') && !document.querySelector('[aria-label="Saved remote research sources"]')?.textContent.includes('Node reference')`, 'filtered sources');
  assert.equal(await read(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(first.id)}`), true);
  await read("document.querySelector('.research-source-search button').focus(); document.querySelector('.research-source-search button').click()");
  await until("document.activeElement?.id === 'research-source-search' && document.querySelector('.research-source-search p')?.textContent.includes('Showing 2 of 2')", 'clear and focus');
  await read(`document.querySelector('.project-card[data-project-id="${second.id}"] button').click()`);
  await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(second.id)}`, 'selected project');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realApi: true,
    scopedSourceSearch: true, selectionPreservedDuringFiltering: true, clearRestoresFocus: true, projectSwitch: true, remoteFetch: false }));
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
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
