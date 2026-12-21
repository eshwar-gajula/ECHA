import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../../dist/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../../dist/cdp.js';
import { discoverBrowserExecutable } from '../../dist/browser-task.js';
import { ModelRegistry } from '../../dist/models.js';
import { runRemoteWorker } from '../../dist/remote-worker-client.js';
import { RemoteWorkers } from '../../dist/remote-workers.js';
import { Store } from '../../dist/storage.js';

/** Isolated production UI, real SQLite and a loopback numeric worker. */
export async function verifyRemoteNumericWorker(rootDir, webDir) {
  const executable = discoverBrowserExecutable();
  assert.ok(executable, 'An installed Chrome or Edge browser is required');
  const directory = await mkdtemp(join(tmpdir(), 'echa-numeric-worker-ui-'));
  let store, app, server, browser, page, failure;
  let stage = 'fixture';
  try {
    store = new Store(join(directory, 'echa.db'));
    const project = store.createProject('Numeric worker fixture');
    store.setProjectPrivacyPolicy(project.id, 0, 'cloud-assisted');
    const owner = randomBytes(32).toString('hex');
    app = createApi(store, owner, new ModelRegistry([]), join(webDir, 'dist'));
    server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
    const local = server;
    if (!local.address()) await new Promise((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
    const address = local.address(); assert.ok(address && typeof address !== 'string');
    const origin = `http://127.0.0.1:${address.port}`, base = `/v1/projects/${project.id}`;
    browser = await launchIsolatedBrowser(executable);
    // The CDP transport defaults to blocking writes. Admit only the two
    // exact fixture requests after verifying their intended payloads.
    const permitted = new Set(['register', 'enqueue']);
    page = await createPage(browser.client, origin, undefined, request => {
      if (request.method !== 'POST' || typeof request.url !== 'string' || typeof request.postData !== 'string') return false;
      const url = new URL(request.url);
      if (url.origin !== origin || url.search) return false;
      let body; try { body = JSON.parse(request.postData); } catch { return false; }
      if (permitted.has('register') && url.pathname === `${base}/remote-workers` && body.name === 'Numeric fixture' && body.capability === 'numeric-stats') {
        permitted.delete('register'); return true;
      }
      if (permitted.has('enqueue') && url.pathname === `${base}/remote-jobs` && body.input === '[1,2,3]' && body.capability === 'numeric-stats') {
        permitted.delete('enqueue'); return true;
      }
      return false;
    });
    const client = browser.client, session = page.sessionId;
    const read = expression => evaluate(client, session, expression);
    async function until(expression, label) {
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) { if (await read(`Boolean(${expression})`)) return; await delay(100); }
      throw new Error(`Timed out waiting for ${label}`);
    }
    async function click(selector) {
      await until(`document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled`, selector);
      assert.equal(await read(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e || e.disabled)return false;e.click();return true})()`), true);
    }
    async function fill(selector, value) {
      await until(`document.querySelector(${JSON.stringify(selector)})`, selector);
      await read(`document.querySelector(${JSON.stringify(selector)}).focus()`);
      await client.send('Input.insertText', { text: value }, session);
    }
    async function select(selector, value) {
      await until(`document.querySelector(${JSON.stringify(selector)})`, selector);
      await read(`(() => {const e=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    }
    stage = 'unlock';
    await fill('#api-token', owner); await click('.unlock-card button');
    await until(`Array.from(document.querySelector('#project-context-select')?.options ?? []).some(o=>o.value===${JSON.stringify(project.id)})`, 'project');
    await select('#project-context-select', project.id);
    stage = 'register';
    await until("document.querySelector('#workspace-developer')", 'developer'); await click('#workspace-developer');
    await fill('#remote-worker-name', 'Numeric fixture'); await select('#remote-worker-capability', 'numeric-stats');
    await click('form:has(#remote-worker-name) button');
    await until("document.querySelector('[aria-label=\"One-time worker credential\"]')?.value.length === 43", 'credential');
    const credential = await read("document.querySelector('[aria-label=\"One-time worker credential\"]').value");
    await click('#remote-workers-title ~ div button');
    stage = 'enqueue';
    await select('#remote-job-capability', 'numeric-stats'); await fill('#remote-job-input', '[1,2,3]');
    await click('form:has(#remote-job-input) button');
    const workers = new RemoteWorkers(store);
    await until("document.body.textContent.includes('Remote job queued.')", 'queued');
    const queued = workers.jobPage(project.id, { state: 'queued', limit: 50 }).jobs;
    assert.equal(queued.length, 1); assert.equal(queued[0].capability, 'numeric-stats');
    stage = 'worker';
    await runRemoteWorker(origin, credential, new AbortController().signal, fetch, true, { capability: 'numeric-stats' });
    const complete = workers.jobPage(project.id, { state: 'completed', limit: 50 }).jobs;
    assert.equal(complete.length, 1);
    assert.deepEqual(JSON.parse(complete[0].result), { count: 3, min: 1, max: 3, mean: 2, variance: 2 / 3 });
    await select('#remote-job-state', 'completed');
    await until(`document.querySelector('#remote-workers-title')?.parentElement.textContent.includes(${JSON.stringify(complete[0].id)})`, 'completed result');
    await until(`document.querySelector('#remote-workers-title')?.parentElement.textContent.includes(${JSON.stringify(complete[0].result)})`, 'rendered numeric result');
    stage = 'local-only';
    const policy = store.getProjectPrivacyPolicy(project.id);
    store.setProjectPrivacyPolicy(project.id, policy.revision, 'local-only'); workers.restrictProject(project.id);
    const rejected = await app.request(`${base}/remote-jobs`, { method: 'POST', headers: { authorization: `Bearer ${owner}`, 'content-type': 'application/json' },
      body: JSON.stringify({ input: '[4]', key: 'restricted', capability: 'numeric-stats' }) });
    assert.equal(rejected.status, 403);
    assert.equal((await app.request('/worker/v1/claim', { method: 'POST', headers: { authorization: `Bearer ${credential}` } })).status, 401);
    assert.equal(permitted.size, 0);
    return { passed: true, browser: browser.browserProduct, productionAssets: true, realLoopbackWorker: true,
      numericResultVerified: true, registrationAndQueueUI: true, localOnlyRejected: true, externalNetwork: false };
  } catch (error) { failure = new Error(`Numeric worker smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error }); }
  finally {
    const errors = [];
    try { page?.close(); } catch (error) { errors.push(error); }
    try { await browser?.close(); } catch (error) { errors.push(error); }
    try { app?.dispose(); } catch (error) { errors.push(error); }
    if (server) try { server.closeAllConnections(); const local = server; await new Promise((ok, fail) => local.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
    try { store?.close(); } catch (error) { errors.push(error); }
    try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
    if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
  }
  throw failure;
}
