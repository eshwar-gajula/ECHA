import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { Harness } from '../src/harness.js';
import { InferenceAdmission } from '../src/inference-admission.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

// Exercises the production UI and gateway with a deterministic provider protocol fixture.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-home-start-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Home local start fixture');
  let inference = 0;
  const registry = new ModelRegistry([{ id: 'local-fixture', kind: 'local', baseUrl: 'http://127.0.0.1:1/v1' }],
    (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/models')) return Response.json({ data: [{ id: 'local-fixture-model', capabilities: ['chat', 'tools'] }] });
      if (url.endsWith('/api/tags')) return Response.json({ models: [] });
      if (!url.endsWith('/chat/completions')) throw new Error('Unexpected provider request');
      inference++;
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
        name: 'task_recordCompletion', arguments: '{"evidence":"Synthetic local task observation"}'
      } }] } }] });
    }) as typeof fetch, { admission: new InferenceAdmission({ localConcurrency: 2, minimumFreeBytes: 0 }) });
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'), new Harness(store, registry));
  const api = app;
  const base = `/v1/projects/${project.id}/tasks`;
  const runs: unknown[] = [], unexpected: string[] = [];
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const url = new URL(request.url);
    if (request.method !== 'GET') {
      if (request.method !== 'POST' || url.search || ![base, base + '/run-next'].includes(url.pathname)) {
        unexpected.push(url.pathname); return new Response(null, { status: 403 });
      }
      if (url.pathname.endsWith('/run-next')) runs.push(await request.clone().json());
    }
    return api.fetch(request);
  } });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin + '/', undefined, request => {
    if (request.method !== 'POST' || typeof request.url !== 'string') return false;
    const url = new URL(request.url);
    return url.origin === origin && !url.search && [base, base + '/run-next'].includes(url.pathname);
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const el=document.querySelector(${JSON.stringify(selector)}); if(!el||el.disabled)return false; el.click();return true })()`), true);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("document.querySelector('#home-task-objective')", 'Home');
  const startSelector = "[...document.querySelectorAll('.home-task-composer button')].find(x=>x.textContent==='Create and start locally')";
  await until(`(${startSelector})?.title.includes('local-fixture-model')`, 'local tool discovery');
  assert.equal(await read<boolean>(`(${startSelector}).disabled`), true, 'empty task cannot start');
  await read("document.querySelector('#home-task-objective').focus()");
  await client.send('Input.insertText', { text: 'Summarize the project status' }, session);
  await until(`!(${startSelector}).disabled`, 'enabled start');
  assert.equal(await read<boolean>(`(() => {const el=(${startSelector});if(!el||el.disabled)return false;el.click();return true})()`), true);
  await until("document.querySelector('.notice')?.textContent.includes('Local task returned')", 'local result');
  assert.equal(inference, 1);
  const tasks = store.listTasks(project.id);
  assert.equal(tasks.length, 1); assert.equal(tasks[0]?.state, 'verifying');
  assert.equal(tasks[0]?.objective, 'Summarize the project status');
  assert.deepEqual(runs, [{ privacy: 'local-only', model: 'local-fixture-model', providerId: 'local-fixture', taskId: tasks[0]?.id }]);
  assert.deepEqual(unexpected, []);
  assert.equal(await read("document.querySelector('#home-task-objective').value"), '');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, taskState: tasks[0]?.state,
    localOnly: true, inferenceRequests: inference, limitation: 'Provider response is a deterministic fixture. Real model inference is unverified by this smoke.' }));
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
