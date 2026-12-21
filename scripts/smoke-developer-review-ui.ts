import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { Store } from '../src/storage.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

// Exercises the real review endpoint. The isolated test runner is never invoked.
const executable = discoverBrowserExecutable(), addon = loadNativeWorkspaceAddon();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
assert.ok(addon, 'The native workspace addon is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-developer-review-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  const workspace = join(directory, 'workspace');
  await mkdir(workspace);
  await writeFile(join(workspace, 'sample.ts'), 'export const run = (input: string) => eval(input);\n');
  await writeFile(join(workspace, 'sample.test.ts'), 'import test from "node:test"; test("sample", () => {});\n');
  const identity = await captureWorkspaceDirectoryIdentity(workspace); assert.ok(identity);
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Review fixture'), other = store.createProject('Other fixture');
  const task = store.createTask(project.id, 'Review fixture source');
  store.transitionTask(project.id, task.id, task.revision, 'running');
  store.setTaskWorkspaceIdentity(project.id, task.id, identity);
  const otherTask = store.createTask(other.id, 'Other project task');
  const registry = new ModelRegistry([]), token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'), new Harness(store, registry, workspace, undefined, undefined, addon));
  const api = app;
  const reviewPath = `/v1/projects/${project.id}/tasks/${task.id}/workspace/independent-review`;
  assert.equal((await api.request(reviewPath, { method: 'POST' })).status, 401);
  assert.equal((await api.request(reviewPath.replace(project.id, other.id), {
    method: 'POST', headers: { authorization: `Bearer ${token}` }
  })).status, 404);
  assert.equal((await api.request(`/v1/projects/${project.id}/tasks/${otherTask.id}/workspace/independent-review`, {
    method: 'POST', headers: { authorization: `Bearer ${token}` }
  })).status, 404);
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const localServer = server;
  if (!localServer.address()) await new Promise<void>((ok, fail) => { localServer.once('listening', ok); localServer.once('error', fail); });
  const address = localServer.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}`, undefined, request =>
    request.method === 'POST' && new URL(String(request.url)).pathname === reviewPath);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let attempt = 0; attempt < 300; attempt++) { if (await read<boolean>(expression)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  const visible = (selector: string) => `(() => { const e = document.querySelector(${JSON.stringify(selector)}); return !!e && e.getClientRects().length > 0; })()`;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  await until(visible('#api-token'), 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until(visible('#workspace-developer'), 'developer navigation');
  await read(`(() => { const e = document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(project.id)}); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(project.id)}`, 'review project selected');
  await read("document.querySelector('#workspace-developer').click()");
  await until(visible('[aria-label="Isolated Node tests"]'), 'isolated tests form');
  assert.equal(await read("!!document.querySelector('fieldset legend') && !!document.querySelector('input[name=isolated-test-scope]')"), true);
  // Select by label text, independently of the input's position in the DOM.
  await read("Array.from(document.querySelectorAll('label')).find(e => e.textContent.includes('Selected test files')).querySelector('input').click()");
  await until(visible('#isolated-test-paths'), 'selected path form');
  assert.equal(await read("document.querySelector('section[aria-label=\"Isolated Node tests\"] button[type=submit]').disabled"), true);
  async function input(text: string) {
    await read("document.querySelector('#isolated-test-paths').focus(); document.querySelector('#isolated-test-paths').select()");
    await client.send('Input.insertText', { text }, session);
  }
  await input('../outside.test.ts');
  await until("document.querySelector('#isolated-test-paths')?.getAttribute('aria-invalid') === 'true'", 'invalid path announcement');
  assert.equal(await read("!!document.querySelector('section[aria-label=\"Isolated Node tests\"] [role=alert]')"), true);
  await input('sample.test.ts');
  await until("document.querySelector('#isolated-test-paths')?.value === 'sample.test.ts' && document.querySelector('#isolated-test-paths')?.getAttribute('aria-invalid') === 'false'", 'valid selected path');
  const runnerAvailable = await read<boolean>("!document.querySelector('section[aria-label=\"Isolated Node tests\"] button[type=submit]').disabled");
  await until(visible('[aria-label="Independent workspace review"]'), 'independent review');
  await read("Array.from(document.querySelectorAll('section[aria-label=\"Independent workspace review\"] button')).find(e => e.textContent.includes('Review saved evidence')).click()");
  await until("!!document.querySelector('[aria-label=\"Workspace review findings\"]')", 'review findings');
  assert.equal(await read("document.querySelector('[aria-label=\"Workspace review findings\"]').textContent.includes('dynamic code')"), true);
  assert.equal(await read("document.querySelector('section[aria-label=\"Independent workspace review\"]').textContent.includes('2 of 2 captured files reviewed')"), true);
  await read("document.querySelector('#workspace-projects').click()");
  await until(visible('#projects-workspace-title'), 'project navigation');
  await read(`(() => { const e = document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(other.id)}); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(other.id)}`, 'other project selected');
  await read("document.querySelector('#workspace-developer').click()");
  await until(visible('#developer-title'), 'other developer workspace');
  assert.equal(await read("!!document.querySelector('[aria-label=\"Workspace review findings\"]')"), false);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realIndependentReview: true,
    inputValidation: true, projectIsolation: true, runnerAvailable, selectedTestsExecuted: false }));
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
