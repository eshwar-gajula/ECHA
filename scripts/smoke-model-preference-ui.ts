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
import { getProjectModelPreference } from '../src/project-model-preferences.js';
import { Store } from '../src/storage.js';

const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-model-preference-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Model routing fixture');
  // The adapter supplies a deterministic catalog only. No inference is requested.
  let catalogRequests = 0;
  const registry = new ModelRegistry([{ id: 'fixture-local', kind: 'local', baseUrl: 'http://127.0.0.1:12345/v1' }],
    async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.pathname, '/v1/models');
      assert.equal(init?.method ?? 'GET', 'GET');
      catalogRequests++;
      return Response.json({ data: [{ id: 'fixture-first', capabilities: ['chat'] }, { id: 'fixture-second', capabilities: ['chat'] }] });
    });
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, 'http://127.0.0.1:' + address.port + '/', undefined,
    request => request.method === 'PUT' && request.url === 'http://127.0.0.1:' + address.port + '/v1/projects/' + project.id + '/model-preference');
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
    assert.equal(await read<boolean>('(() => {const b=[...document.querySelectorAll(".project-model-preference button")].find(e=>e.textContent===' + JSON.stringify(label) + ');if(!b || b.disabled)return false;b.click();return true;})()'), true);
  }
  async function select(model: string) {
    const key = JSON.stringify(['fixture-local', model]);
    await read('(() => {const e=document.querySelector("#model-select");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(e,' + JSON.stringify(key) + ');e.dispatchEvent(new Event("change",{bubbles:true}));})()');
    await until('document.querySelector("#model-select")?.value === ' + JSON.stringify(key), 'model selection');
  }
  await until('document.querySelector("#api-token")', 'unlock');
  await read('document.querySelector("#api-token").focus()'); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button'); await until('document.querySelector("#workspace-settings")', 'workspace');
  await click('#workspace-settings');
  await until('document.querySelector("#model-select")?.options.length === 2 && document.querySelector("#project-context-select")?.value === ' + JSON.stringify(project.id), 'catalog and project');
  await until('document.querySelector(".project-model-preference")?.textContent.includes("automatic model selection")', 'initial preference');
  const firstKey = JSON.stringify(['fixture-local', 'fixture-first']);
  await select('fixture-second');
  await until('document.querySelector(".project-model-selection-status")', 'manual status');
  await button('Save selected model for project');
  await until('document.querySelector(".project-model-preference")?.textContent.includes("Project model preference saved.")', 'saved preference');
  assert.deepEqual(getProjectModelPreference(store.db, project.id)?.route, { providerId: 'fixture-local', model: 'fixture-second' });
  await select('fixture-first'); await button('Return to project routing');
  await until('!document.querySelector(".project-model-selection-status") && document.querySelector("#model-select")?.value === ' + JSON.stringify(JSON.stringify(['fixture-local', 'fixture-second'])), 'saved route restored');
  assert.equal(getProjectModelPreference(store.db, project.id)?.revision, 1);
  await select('fixture-first'); await button('Use automatic routing');
  await until('document.querySelector(".project-model-preference")?.textContent.includes("Project model routing set to automatic.") && !document.querySelector(".project-model-selection-status")', 'automatic reset');
  await until('document.querySelector("#model-select")?.value === ' + JSON.stringify(firstKey), 'automatic model');
  assert.equal(getProjectModelPreference(store.db, project.id)?.route, null);
  assert.equal(getProjectModelPreference(store.db, project.id)?.revision, 2);
  assert.ok(catalogRequests > 0);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, catalogAdapter: 'deterministic',
    liveInference: false, catalogRequests, savedRoute: true, manualReset: true, persistedAutomaticReset: true }));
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
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
