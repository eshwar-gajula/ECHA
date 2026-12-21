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

// Permission is explicitly denied before the UI requests audio. No microphone or inference is used.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-voice-ui-'));
let store: Store | undefined;
let app: ReturnType<typeof createApi> | undefined;
let server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
let stage = 'fixture';
try {
  store = new Store(join(directory, 'echa.db'));
  const project = store.createProject('Voice smoke project');
  store.createConversation(project.id, 'Voice smoke conversation');
  const task = store.createTask(project.id, 'Background visibility fixture');
  store.transitionTask(project.id, task.id, task.revision, 'running');
  let catalogRequests = 0, inferenceRequests = 0;
  const registry = new ModelRegistry([{ id: 'local-fixture', kind: 'local', baseUrl: 'http://127.0.0.1:1/v1' }],
    (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/models')) {
        catalogRequests++;
        return Response.json({ data: [{ id: 'catalog-only', capabilities: ['chat'] }] });
      }
      if (url.endsWith('/api/tags')) {
        catalogRequests++;
        return Response.json({ models: [] });
      }
      inferenceRequests++;
      throw new Error('Inference is disabled in this smoke test');
    }) as typeof fetch);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const localServer = server;
  if (!localServer.address()) await new Promise<void>((ok, fail) => { localServer.once('listening', ok); localServer.once('error', fail); });
  const address = localServer.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `${origin}/`);
  const client = browser.client, session = page.sessionId;
  assert.ok(client.supportsCommand('Emulation.setDeviceMetricsOverride'));
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  assert.ok(client.supportsCommand('Browser.setPermission'), 'Browser must support explicit microphone denial');
  await client.send('Browser.setPermission', { permission: { name: 'microphone' }, setting: 'denied', origin });
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) {
      if (await read<boolean>(expression)) return;
      await delay(100);
    }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) return false; el.click(); return true; })()`), true,
      'Expected enabled control exists');
  }
  stage = 'unlock';
  await until("!!document.querySelector('#api-token')", 'token input');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("!!document.querySelector('#workspace-chat')", 'navigation');
  await until("document.querySelector('.home-active-work-list')?.textContent.includes('Background visibility fixture')", 'running task on Home');
  stage = 'voice denial';
  await click('#workspace-chat');
  await until("!!document.querySelector('[aria-label=\"Start local push-to-talk\"]:not(:disabled)')", 'voice control');
  assert.equal(await read<string>("navigator.permissions.query({name:'microphone'}).then(p => p.state)"), 'denied');
  await click('[aria-label="Start local push-to-talk"]');
  await until("document.querySelector('.push-to-talk-status[role=alert]')?.textContent.includes('Microphone permission was denied')", 'permission denial alert');
  assert.equal(await read("document.querySelector('[aria-label=\"Start local push-to-talk\"]').getAttribute('aria-pressed')"), 'false');
  assert.equal(await read("document.querySelector('#message-draft').value"), '');
  assert.equal(store.getTask(project.id, task.id)?.state, 'running', 'Task remains running through the denied request');
  stage = 'background task visibility';
  await click('button[aria-label="ECHA Home"]');
  await until("document.querySelector('.home-active-work-list')?.textContent.includes('Background visibility fixture')", 'background task after voice denial');
  assert.equal(await read("document.querySelector('.home-active-work-list')?.textContent.includes('Working')"), true);
  assert.ok(catalogRequests > 0, 'Only the local catalog fixture was queried');
  assert.equal(inferenceRequests, 0, 'No model inference is permitted');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    microphonePermission: 'denied', denialAlert: true, taskStillRunning: true, taskVisible: true, inferenceRequests,
    limitation: 'No physical microphone, recording, transcription or inference was tested.' }));
} catch (error) {
  failure = new Error(`Voice UI smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error });
} finally {
  const cleanupErrors: unknown[] = [];
  try { page?.close(); } catch (error) { cleanupErrors.push(error); }
  try { await browser?.close(); } catch (error) { cleanupErrors.push(error); }
  try { app?.dispose(); } catch (error) { cleanupErrors.push(error); }
  if (server) {
    try {
      if ('closeAllConnections' in server) server.closeAllConnections();
      const localServer = server;
      await new Promise<void>((ok, fail) => localServer.close(error => error ? fail(error) : ok()));
    } catch (error) { cleanupErrors.push(error); }
  }
  try { store?.close(); } catch (error) { cleanupErrors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); }
  catch (error) { cleanupErrors.push(error); }
  if (cleanupErrors.length) {
    if (failure) console.warn(`Isolated smoke cleanup reported ${cleanupErrors.length} error(s).`);
    else failure = new AggregateError(cleanupErrors, 'Isolated smoke cleanup failed.');
  }
}
if (failure) throw failure;
