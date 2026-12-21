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

const directory = await mkdtemp(join(tmpdir(), 'echa-reload-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let registry: ModelRegistry | undefined;
try {
  const executable = discoverBrowserExecutable(); assert.ok(executable);
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Reload fixture'), conversation = store.createConversation(project.id, 'Reload conversation');
  let requests = 0, upstream!: ReadableStreamDefaultController<Uint8Array>;
  registry = new ModelRegistry([{ id: 'fixture-local', kind: 'local', baseUrl: 'http://127.0.0.1:12345/v1' }],
    (async (input, init) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture-model', capabilities: ['chat'] }] });
      const body = JSON.parse(String(init?.body ?? '{}')) as { stream?: boolean };
      if (!body.stream) return Response.json({ choices: [{ message: { content: 'Probe' }, finish_reason: 'stop' }] });
      requests++;
      return new Response(new ReadableStream<Uint8Array>({ start(controller) { upstream = controller; } }), { headers: { 'content-type': 'text/event-stream' } });
    }) as typeof fetch);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, process.env.ECHA_SMOKE_WEB_DIR ?? resolve('web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = 'http://127.0.0.1:' + address.port;
  page = await createPage(browser.client, origin + '/', undefined, req => typeof req.url === 'string' && req.url.startsWith(origin + '/v1/') && ['POST', 'PUT', 'DELETE'].includes(String(req.method)));
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>('Boolean(' + expression + ')')) return; await delay(100); }
    throw new Error('Timed out: ' + label + ' ' + JSON.stringify(await read('({alerts:[...document.querySelectorAll("[role=alert],[role=status]")].map(e=>e.textContent?.slice(0,180)),text:document.body.innerText.slice(-2000)})')) + ` requests=${requests} runs=${JSON.stringify(store?.db.prepare('SELECT state,sequence FROM chat_stream_runs').all())}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>('(() => {const e=document.querySelector(' + JSON.stringify(selector) + '); if(!e || e.disabled) return false; e.click();return true;})()'), true);
  }
  async function unlock() {
    await until('document.querySelector("#api-token")', 'unlock');
    await read('document.querySelector("#api-token").focus()'); await client.send('Input.insertText', { text: token }, session);
    await click('.unlock-card button');
    await until('document.querySelector("#workspace-chat") && document.querySelector("#project-context-select")?.value === ' + JSON.stringify(project.id), 'project');
    await click('#workspace-chat');
  }
  const frame = (text: string) => new TextEncoder().encode('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: text } }] }) + '\n\n');
  await unlock();
  await until('document.querySelector("#message-draft") && !document.querySelector("#message-draft").disabled', 'composer');
  await read('document.querySelector("#message-draft").focus()'); await client.send('Input.insertText', { text: 'Question' }, session);
  await click('[aria-label="Send message"]');
  for (let i = 0; i < 300 && !upstream; i++) await delay(100);
  assert.ok(upstream); upstream.enqueue(frame('Before reload '));
  await until('document.body.textContent.includes("Before reload")', 'first delta');
  await client.send('Page.reload', {}, session);
  await unlock();
  await until('document.body.textContent.includes("Before reload")', 'replayed delta');
  upstream.enqueue(frame('after reload'));
  upstream.enqueue(new TextEncoder().encode('data: [DONE]\n\n')); upstream.close();
  await until('document.body.textContent.includes("Before reload after reload") && !document.querySelector(".stop-button")', 'completed answer');
  const messages = store.listMessages(project.id, conversation.id) ?? [];
  assert.equal(messages.filter(m => m.role === 'assistant').length, 1);
  assert.equal(messages.at(-1)?.content, 'Before reload after reload'); assert.equal(requests, 1);
  await until('document.querySelector("#message-draft") && !document.querySelector("#message-draft").disabled', 'second composer');
  await read('document.querySelector("#message-draft").focus()'); await client.send('Input.insertText', { text: 'Stop question' }, session);
  await click('[aria-label="Send message"]');
  for (let i = 0; i < 300 && requests < 2; i++) await delay(100);
  assert.equal(requests, 2); upstream.enqueue(frame('Partial stop'));
  await until('document.body.textContent.includes("Partial stop")', 'second partial');
  await client.send('Page.reload', {}, session); await unlock();
  await until('document.body.textContent.includes("Partial stop")', 'second replay');
  await click('.stop-button');
  for (let i = 0; i < 100 && !store.db.prepare("SELECT 1 FROM chat_stream_runs WHERE state='cancelled'").get(); i++) await delay(50);
  assert.ok(store.db.prepare("SELECT 1 FROM chat_stream_runs WHERE state='cancelled'").get());
  assert.equal((store.listMessages(project.id, conversation.id) ?? []).filter(m => m.role === 'assistant').length, 1);
  assert.equal(requests, 2);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, inferenceAdapter: 'controllable fixture', liveInference: false, reloadReplay: true, persistedOnce: true, stopAfterReload: true, inferenceRequests: requests }));
} finally {
  page?.close(); await browser?.close(); app?.dispose(); registry?.dispose();
  if (server) { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server; await new Promise<void>(ok => local.close(() => ok())); }
  store?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
