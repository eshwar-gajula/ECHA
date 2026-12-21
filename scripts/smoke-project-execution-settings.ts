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

// Production assets and gateway with an isolated database and deterministic provider fixture.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-execution-settings-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const other = store.createProject('Unchanged project');
  await delay(5);
  const project = store.createProject('Budget project');
  let inference = 0;
  const registry = new ModelRegistry([{ id: 'local-fixture', kind: 'local', baseUrl: 'http://127.0.0.1:1/v1' }],
    (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/models')) return Response.json({ data: [{ id: 'fixture-tools', capabilities: ['chat', 'tools'] }] });
      if (url.endsWith('/api/tags')) return Response.json({ models: [] });
      if (!url.endsWith('/chat/completions')) throw new Error('Unexpected provider request');
      inference++;
      if (inference === 1) return Response.json({ choices: [{ message: { content: 'Preparing the result.' } }] });
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
        name: 'task_recordCompletion', arguments: '{"evidence":"Synthetic fixture result"}'
      } }] } }] });
    }) as typeof fetch, { admission: new InferenceAdmission({ localConcurrency: 2, minimumFreeBytes: 0 }) });
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'), new Harness(store, registry));
  const api = app, base = `/v1/projects/${project.id}`;
  const writes: Array<{ path: string; body: unknown; status: number }> = [], unexpected: string[] = [];
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const url = new URL(request.url);
    if (request.method !== 'GET') {
      const allowed = (request.method === 'PUT' && url.pathname === `${base}/execution-settings`) ||
        (request.method === 'POST' && [base + '/tasks', base + '/tasks/run-next'].includes(url.pathname));
      if (!allowed || url.search) { unexpected.push(url.pathname); return new Response(null, { status: 403 }); }
      const body = await request.clone().json();
      const response = await api.fetch(request);
      writes.push({ path: url.pathname, body, status: response.status });
      return response;
    }
    return api.fetch(request);
  } });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin + '/', undefined, request => {
    if (typeof request.url !== 'string') return false;
    const url = new URL(request.url);
    return url.origin === origin && !url.search && ((request.method === 'PUT' && url.pathname === `${base}/execution-settings`) ||
      (request.method === 'POST' && [base + '/tasks', base + '/tasks/run-next'].includes(url.pathname)));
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
  async function unlock() {
    await until("document.querySelector('#api-token')", 'unlock');
    await read("document.querySelector('#api-token').focus()");
    await client.send('Input.insertText', { text: token }, session);
    await click('.unlock-card button');
    await until("document.querySelector('#workspace-projects')", 'workspace navigation');
  }
  async function selectProject(id: string) {
    await until("document.querySelector('#project-context-select')", 'project selector');
    await read(`(() => { const el=document.querySelector('#project-context-select'); el.value=${JSON.stringify(id)}; el.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    await until(`document.querySelector('#project-context-select')?.value===${JSON.stringify(id)}`, 'project switch');
  }
  const budget = "[...document.querySelectorAll('section')].find(x=>x.querySelector('h3')?.textContent==='Project execution budget')?.querySelector('select')";
  async function budgetValue(value: number) { await until(`(${budget})?.value===${JSON.stringify(String(value))}`, `budget ${value}`); }
  await unlock();
  await selectProject(project.id);
  await click('#workspace-projects');
  await budgetValue(12);
  await read(`(() => { const el=(${budget}); el.value='1'; el.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await until("document.body.textContent.includes('Project execution settings saved.')", 'save confirmation');
  await budgetValue(1);
  assert.deepEqual(writes[0], { path: `${base}/execution-settings`, body: { maxSteps: 1, revision: 0 }, status: 200 });
  // A full document reload also resets the in-memory query cache and requires reauthentication.
  await client.send('Page.reload', {}, session);
  await unlock(); await selectProject(project.id); await click('#workspace-projects'); await budgetValue(1);
  await selectProject(other.id); await budgetValue(12);
  await selectProject(project.id); await budgetValue(1);
  await click('#workspace-home');
  await until("document.querySelector('#home-task-objective')", 'Home');
  await read("document.querySelector('#home-task-objective').focus()");
  await client.send('Input.insertText', { text: 'Check bounded native execution' }, session);
  const start = "[...document.querySelectorAll('.home-task-composer button')].find(x=>x.textContent==='Create and start locally')";
  await until(`(${start}) && !(${start}).disabled`, 'local start');
  await read(`(${start}).click()`);
  await until("document.querySelector('.notice')?.textContent.includes('Local task returned')", 'bounded task result');
  const tasks = store.listTasks(project.id);
  assert.equal(tasks.length, 1); assert.equal(tasks[0]?.state, 'blocked'); assert.equal(inference, 1);
  assert.match(tasks[0]?.evidence ?? '', /limit|budget/iu);
  assert.equal(store.listTasks(other.id).length, 0);
  // The other project retains its default budget and can reach the second fixture response.
  inference = 0;
  const otherTask = store.createTask(other.id, 'Check independent project budget');
  const response = await api.request(`/v1/projects/${other.id}/tasks/run-next`, { method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ privacy: 'local-only', model: 'fixture-tools', providerId: 'local-fixture', taskId: otherTask.id }) });
  assert.equal(response.status, 200);
  assert.equal(store.getTask(other.id, otherTask.id)?.state, 'verifying'); assert.equal(inference, 2);
  assert.deepEqual(unexpected, []);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, savedAndReloaded: true,
    projectIsolation: true, limitedTaskState: tasks[0]?.state, independentTaskState: 'verifying', fixtureCalls: [1, 2],
    limitation: 'Deterministic provider fixture only. Real model inference is unverified by this smoke.' }));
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
