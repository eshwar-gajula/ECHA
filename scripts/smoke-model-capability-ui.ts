import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

const executable = discoverBrowserExecutable(); assert.ok(executable);
const directory = await mkdtemp(join(tmpdir(), 'echa-capability-ui-'));
const token = randomBytes(32).toString('hex');
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
const observed: Array<{ method: string; status?: number; failure?: boolean }> = [];
const registry = new ModelRegistry([{ id: 'ollama-custom', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }]);
try {
  const web = join(directory, 'web');
  await new Promise<void>((ok, fail) => {
    const build = spawn(process.execPath, [resolve('web/node_modules/vite/bin/vite.js'), 'build', '--outDir', web],
      { cwd: resolve('web'), stdio: 'ignore' });
    build.once('error', fail); build.once('exit', code => code === 0 ? ok() : fail(new Error('WEB_BUILD_FAILED')));
  });
  store = new Store(join(directory, 'state.sqlite')); store.createProject('Capability UI smoke');
  app = createApi(store, token, registry, web);
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const entry = new URL(request.url).pathname === '/v1/models/capability-check' ? { method: request.method } as typeof observed[number] : undefined;
    if (entry) observed.push(entry);
    try { const result = await api.fetch(request); if (entry) entry.status = result.status; return result; }
    catch (error) { if (entry) entry.failure = true; throw error; }
  } });
  if (!server.address()) await new Promise<void>((ok, fail) => { server!.once('listening', ok); server!.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  assert.equal((await fetch(base + '/v1/models/capability-check')).status, 401);
  browser = await launchIsolatedBrowser(executable); page = await createPage(browser.client, base, undefined, request =>
    typeof request.url === 'string' && new URL(request.url).origin === base &&
    new URL(request.url).pathname === '/v1/models/capability-check' && request.method === 'POST');
  const client = browser.client, session = page.sessionId;
  const network: Array<{ event: string; status?: number; error?: string }> = [];
  const unlisten = client.onEvent(event => {
    if (event.method === 'Network.loadingFailed') network.push({ event: 'failed', error: String(event.params?.errorText ?? '') });
    if (event.method === 'Network.responseReceived') {
      const response = event.params?.response as { url?: string; status?: number } | undefined;
      if (response?.url?.includes('/v1/models/capability-check')) network.push({ event: 'response', status: response.status });
    }
  });
  await client.send('Network.enable', {}, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(work: () => Promise<boolean>, label: string) {
    for (let i = 0; i < 300; i++) { if (await work()) return; await delay(100); }
    throw new Error(`Timed out: ${label}`);
  }
  const button = (label: string) => `Array.from(document.querySelectorAll('button')).find(e => e.textContent.trim() === ${JSON.stringify(label)})`;
  await until(() => read<boolean>("!!document.querySelector('#api-token')"), 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until(() => read<boolean>("!!document.querySelector('#workspace-settings')"), 'settings');
  await read("document.querySelector('#workspace-settings').click()");
  await until(() => read<boolean>("!!document.querySelector('#capability-probe-model option')"), 'catalog');
  await read(`(() => { const el = document.querySelector('#capability-probe-model'); const option = Array.from(el.options).find(o => o.textContent.includes('qwen2.5:1.5b')); if (!option) throw Error('MODEL_MISSING'); el.value = option.value; el.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  await until(() => read<boolean>("Array.from(document.querySelectorAll('details.model-catalog-details')).some(e => e.textContent.includes('This sends four synthetic requests to ollama-custom for qwen2.5:1.5b'))"), 'selected model');
  await read("Array.from(document.querySelectorAll('details.model-catalog-details')).find(e => e.textContent.includes('This sends four synthetic requests to ollama-custom for qwen2.5:1.5b')).open = true");
  await until(() => read<boolean>(`!!${button('Run capability check')} && !${button('Run capability check')}.disabled`), 'check control');
  await read(`${button('Run capability check')}.click()`);
  try { await until(async () => !!store!.db.prepare('SELECT 1 FROM model_capability_history').get(), 'real inference'); }
  catch (error) {
    const alerts = await read<string[]>("Array.from(document.querySelectorAll('[role=alert]')).map(e => e.textContent.trim()).filter(t => t.includes('capability'))");
    console.error(JSON.stringify({ observed, alerts, network })); throw error;
  }
  unlisten();
  const row = store.db.prepare('SELECT report FROM model_capability_history').get() as { report: string };
  const result = JSON.parse(row.report) as { checks: Record<string, { outcome: string }> };
  assert.equal(Object.values(result.checks).length, 4);
  assert.ok(Object.values(result.checks).every(check => check.outcome === 'passed'), JSON.stringify(result.checks));
  await until(() => read<boolean>("document.body.textContent.includes('Last checked') && document.body.textContent.includes('structured-output · passed')"), 'display result');
  assert.ok(!row.report.includes(token));
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    realOllama: true, checks: Object.fromEntries(Object.entries(result.checks).map(([key, value]) => [key, value.outcome])), persisted: true }));
} finally {
  page?.close(); await browser?.close(); await app?.dispose(); registry.dispose();
  if (server) { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server;
    await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); }
  store?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
