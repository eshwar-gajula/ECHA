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
import { Harness } from '../src/harness.js';
import { InferenceAdmission } from '../src/inference-admission.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

// Real production UI, gateway, harness and SQLite. Provider protocol is a fixture.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-selected-task-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Selected task fixture');
  const first = store.createTask(project.id, 'Leave this task queued');
  const selected = store.createTask(project.id, 'Run exactly this task');
  const other = store.createProject('Private project');
  const privateTask = store.createTask(other.id, 'Private unrelated task');
  let inference = 0;
  const registry = new ModelRegistry([{ id: 'local-fixture', kind: 'local', baseUrl: 'http://127.0.0.1:1/v1' }],
    (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/models')) return Response.json({ data: [{ id: 'local-fixture-model', capabilities: ['chat', 'tools'] }] });
      if (url.endsWith('/api/tags')) return Response.json({ models: [] });
      if (!url.endsWith('/chat/completions')) throw new Error('Unexpected provider request');
      inference++;
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
        name: 'task_recordCompletion', arguments: '{"evidence":"Synthetic task observation"}'
      } }] } }] });
    }) as typeof fetch, { admission: new InferenceAdmission({ localConcurrency: 2, minimumFreeBytes: 0 }) });
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'), new Harness(store, registry));
  const api = app, runs: unknown[] = [], unexpected: string[] = [];
  const runPath = `/v1/projects/${project.id}/tasks/run-next`;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const url = new URL(request.url);
    if (request.method !== 'GET') {
      if (request.method !== 'POST' || url.pathname !== runPath || url.search) {
        unexpected.push(url.pathname); return new Response(null, { status: 403 });
      }
      runs.push(await request.clone().json());
    }
    return api.fetch(request);
  } });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin + '/', undefined, request => request.method === 'POST' && request.url === origin + runPath);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    await until(`document.querySelector(${JSON.stringify(selector)})`, selector);
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(e.disabled)return false;e.click();return true})()`), true);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(project.id)})`, 'project option');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('#workspace-tasks');
  await click(`[data-task-id="${selected.id}"]`);
  await until(`document.querySelector('[aria-label="Run selected task: Run exactly this task"]')`, 'selected-run action');
  assert.equal(await read("document.body.textContent.includes('Private unrelated task')"), false);
  await click('[aria-label="Run selected task: Run exactly this task"]');
  await until(`document.querySelector('#selected-task-title')?.textContent==='Run exactly this task' && !document.querySelector('[aria-label="Run selected task: Run exactly this task"]')`, 'selected task result');
  assert.equal(inference, 1);
  assert.equal(runs.length, 1);
  assert.equal((runs[0] as { taskId: string }).taskId, selected.id);
  assert.equal((runs[0] as { privacy: string }).privacy, 'local-only');
  assert.equal(store.getTask(project.id, first.id)?.state, 'queued');
  assert.equal(store.getTask(project.id, selected.id)?.state, 'verifying');
  assert.equal(store.getTask(other.id, privateTask.id)?.state, 'queued');
  assert.deepEqual(unexpected, []);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realGatewayHarnessSQLite: true,
    selectedTaskOnly: true, projectIsolation: true, privacy: 'local-only', providerFixtureRequests: inference,
    limitation: 'Provider protocol fixture only. Real model inference is not verified by this smoke.' }));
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
