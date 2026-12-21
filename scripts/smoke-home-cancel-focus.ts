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

// The provider fixture waits for cancellation. No real inference is performed.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-home-cancel-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Cancellation fixture');
  let inference = 0, aborted = 0;
  const registry = new ModelRegistry([{ id: 'local-fixture', kind: 'local', baseUrl: 'http://127.0.0.1:1/v1' }],
    (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/models')) return Response.json({ data: [{ id: 'fixture-tools', capabilities: ['chat', 'tools'] }] });
      if (url.endsWith('/api/tags')) return Response.json({ models: [] });
      if (!url.endsWith('/chat/completions')) throw new Error('Unexpected provider request');
      inference++;
      const signal = init?.signal;
      assert.ok(signal, 'Provider request must be cancellable');
      return await new Promise<Response>((_resolve, reject) => {
        const cancel = () => { aborted++; reject(new Error('Fixture cancelled')); };
        if (signal.aborted) cancel(); else signal.addEventListener('abort', cancel, { once: true });
      });
    }) as typeof fetch, { admission: new InferenceAdmission({ localConcurrency: 2, minimumFreeBytes: 0 }) });
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'), new Harness(store, registry));
  const api = app, base = `/v1/projects/${project.id}/tasks`;
  const writes: Array<{ path: string; status: number }> = [], unexpected: string[] = [];
  let cancellationAttempts = 0;
  let releaseCancellation: (() => void) | undefined;
  const allowed = (method: string, path: string) => method === 'POST' && (path === base || path === base + '/run-next' ||
    (path.startsWith(base + '/') && /^[^/]+\/cancel-run$/u.test(path.slice(base.length + 1))));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const url = new URL(request.url);
    if (request.method !== 'GET' && (!allowed(request.method, url.pathname) || url.search)) {
      unexpected.push(url.pathname); return new Response(null, { status: 403 });
    }
    if (request.method === 'POST' && url.pathname.endsWith('/cancel-run')) {
      cancellationAttempts++;
      if (cancellationAttempts === 1) return Response.json({ error: 'FIXTURE_UNAVAILABLE' }, { status: 503 });
      await new Promise<void>(resolve => { releaseCancellation = resolve; });
    }
    const response = await api.fetch(request);
    if (request.method !== 'GET') writes.push({ path: url.pathname, status: response.status });
    return response;
  } });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin + '/', undefined, request => {
    if (typeof request.url !== 'string') return false;
    const url = new URL(request.url);
    return url.origin === origin && !url.search && allowed(String(request.method), url.pathname);
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    const focus = await read(`({tag:document.activeElement?.tagName,id:document.activeElement?.id,text:document.activeElement?.textContent?.slice(0,80),disabled:document.querySelector('#home-task-objective')?.disabled})`);
    throw new Error(`Timed out waiting for ${label}; focus ${JSON.stringify(focus)}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const el=document.querySelector(${JSON.stringify(selector)}); if(!el||el.disabled)return false; el.click();return true })()`), true);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("document.querySelector('#home-task-objective')", 'Home');
  await read("document.querySelector('#home-task-objective').focus()");
  await client.send('Input.insertText', { text: 'Cancel this local task' }, session);
  const start = "[...document.querySelectorAll('.home-task-composer button')].find(x=>x.textContent==='Create and start locally')";
  const cancel = "[...document.querySelectorAll('.home-task-composer button')].find(x=>x.textContent==='Cancel local task')";
  await until(`(${start}) && !(${start}).disabled`, 'local start');
  await read(`(${start}).click()`);
  await until(`(${cancel})`, 'cancel button');
  for (let i = 0; i < 100 && inference === 0; i++) await delay(100);
  assert.equal(inference, 1);
  assert.equal(store.listTasks(project.id)[0]?.state, 'running');
  await read(`(${cancel}).focus(); (${cancel}).click()`);
  await until("document.querySelector('#home-task-feedback')?.textContent.includes('Could not confirm cancellation')", 'failed cancellation feedback');
  await until("document.activeElement === document.querySelector('.home-task-composer') || document.activeElement?.id === 'home-task-objective'", 'focus restored after failed cancellation');
  await until(`(${cancel})`, 'retry cancellation');
  await read(`(${cancel}).focus(); (${cancel}).click()`);
  for (let i = 0; i < 100 && !releaseCancellation; i++) await delay(100);
  assert.ok(releaseCancellation, 'second cancellation reached the gateway');
  const otherControl = "[...document.querySelectorAll('.home-task-composer button')].find(x=>x.textContent==='Open conversation')";
  await read(`(${otherControl}).focus()`);
  releaseCancellation();
  await until("document.querySelector('.notice')?.textContent.includes('Local task returned in state: cancelled')", 'cancelled task result');
  await delay(200);
  assert.equal(await read(`document.activeElement === (${otherControl})`), true, 'do not steal focus after user moves it');
  const tasks = store.listTasks(project.id);
  assert.equal(tasks.length, 1); assert.equal(tasks[0]?.state, 'cancelled');
  assert.equal(aborted, 1); await delay(500); assert.equal(inference, 1, 'cancelled inference must not continue or retry');
  // The long-running run-next response may finish after the cancellation response.
  assert.deepEqual([...writes].sort((a, b) => a.path.localeCompare(b.path)),
    [{ path: base, status: 201 }, { path: base + '/run-next', status: 200 },
      { path: `${base}/${tasks[0]!.id}/cancel-run`, status: 200 }].sort((a, b) => a.path.localeCompare(b.path)));
  assert.deepEqual(unexpected, []);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, taskState: 'cancelled',
    inferenceRequests: inference, abortedRequests: aborted, failedCancellationRestoresFocus: true, preservesMovedFocus: true,
    limitation: 'Cancellable provider fixture only. Real model cancellation is unverified by this smoke.' }));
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
