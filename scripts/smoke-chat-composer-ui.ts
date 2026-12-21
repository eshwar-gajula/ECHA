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

const executable = discoverBrowserExecutable(); assert.ok(executable);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-chat-composer-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let registry: ModelRegistry | undefined, browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined, failure: unknown, stage = 'fixture';
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Composer fixture');
  const conversation = store.createConversation(project.id, 'Composer conversation');
  let requests = 0;
  registry = new ModelRegistry([{ id: 'fixture-local', kind: 'local', baseUrl: 'http://127.0.0.1:12345/v1' }],
    (async (input, init) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture-model', capabilities: ['chat'] }] });
      assert.equal(JSON.parse(String(init?.body)).stream, true); requests++;
      return new Response('data: {"choices":[{"index":0,"delta":{"content":"Fixture response"}}]}\n\ndata: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } });
    }) as typeof fetch);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  page = await createPage(browser.client, `${origin}/`, undefined, request =>
    typeof request.url === 'string' && request.url.startsWith(`${origin}/v1/`) && ['POST', 'PUT'].includes(String(request.method)));
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    const state = await read(`({draft:document.querySelector('#message-draft')?.value, disabled:document.querySelector('#message-draft')?.disabled,
      alerts:[...document.querySelectorAll('[role=alert]')].map(e=>e.textContent?.slice(0,180)),
      notices:[...document.querySelectorAll('[role=status]')].map(e=>e.textContent?.slice(0,180)).slice(0,8),
      provenance:document.querySelectorAll('.message-model-provenance').length})`);
    throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(state)}; requests=${requests}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return false;e.click();return true})()`), true);
  }
  async function key(key: string, code: string, virtual: number, modifiers = 0) {
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: virtual, modifiers,
      ...(key === 'Enter' && modifiers === 0 ? { text: '\r', unmodifiedText: '\r' } : {}) }, session);
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: virtual, modifiers }, session);
  }
  async function unlockAndOpen() {
    await until("document.querySelector('#api-token')", 'unlock');
    await read("document.querySelector('#api-token').focus()"); await client.send('Input.insertText', { text: token }, session);
    await click('.unlock-card button');
    await until(`document.querySelector('#workspace-chat') && document.querySelector('#project-context-select')?.value===${JSON.stringify(project.id)}`, 'project');
    await click('#workspace-chat');
    await until("document.querySelector('#message-draft') && !document.querySelector('#message-draft').disabled", 'composer');
  }
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  await unlockAndOpen();
  stage = 'settings';
  await click('.composer-send-preferences summary');
  await until("document.querySelector('#composer-send-mode')?.value==='enter'", 'default shortcut');
  await read("(() => {const e=document.querySelector('#composer-send-mode');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'modified-enter');e.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await until("localStorage.getItem('echa.composer.sendMode.v1')==='modified-enter'", 'saved shortcut');
  stage = 'multiline';
  await read("document.querySelector('#message-draft').focus()");
  const initialHeight = await read<number>("document.querySelector('#message-draft').getBoundingClientRect().height");
  await client.send('Input.insertText', { text: 'First line' }, session);
  await key('Enter', 'Enter', 13);
  await client.send('Input.insertText', { text: 'Second line' }, session);
  await key('Enter', 'Enter', 13);
  await client.send('Input.insertText', { text: 'Third line' }, session);
  await until("document.querySelector('#message-draft')?.value==='First line\\nSecond line\\nThird line'", 'plain Enter line breaks');
  const expanded = await read<number>("document.querySelector('#message-draft').getBoundingClientRect().height");
  assert.ok(expanded > initialHeight, 'Composer should grow beyond its initial two rows');
  assert.equal(requests, 0);
  stage = 'send';
  await key('Enter', 'Enter', 13, 2);
  await until("document.querySelector('.message-model-provenance') && document.querySelector('#message-draft')?.value===''", 'modified Enter response');
  assert.equal(requests, 1);
  assert.ok(store.listMessages(project.id, conversation.id)?.some(message => message.content === 'First line\nSecond line\nThird line'));
  stage = 'reload';
  await client.send('Page.reload', {}, session); await unlockAndOpen();
  await until("document.querySelector('#composer-send-mode')?.value==='modified-enter'", 'restored shortcut');
  await click('.composer-send-preferences summary');
  await read("(() => {const e=document.querySelector('#composer-send-mode');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'enter');e.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await until("localStorage.getItem('echa.composer.sendMode.v1')==='enter'", 'restored default');
  await read("document.querySelector('#message-draft').focus()"); await client.send('Input.insertText', { text: 'Plain Enter question' }, session);
  await key('Enter', 'Enter', 13);
  await until("document.querySelector('#message-draft')?.value==='' && document.querySelectorAll('.message-model-provenance').length>=2", 'plain Enter send');
  assert.equal(requests, 2);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realApi: true,
    inferenceAdapter: 'deterministic', liveInference: false, multiline: true, keyboardShortcuts: true, persistedAfterReload: true,
    initialHeight, expanded }));
} catch (error) { failure = new Error(`Chat composer smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error }); }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); registry?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
