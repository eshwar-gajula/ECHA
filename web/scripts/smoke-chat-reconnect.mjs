import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../../src/api.ts';
import { createPage, evaluate, launchIsolatedBrowser } from '../../src/cdp.ts';
import { discoverBrowserExecutable } from '../../src/browser-task.ts';
import { ModelRegistry } from '../../src/models.ts';
import { Store } from '../../src/storage.ts';

// Run against built production assets. Only the provider is a deterministic fixture.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
const directory = await mkdtemp(join(tmpdir(), 'echa-chat-reconnect-'));
const token = randomBytes(32).toString('hex');
let store, app, server, browser, page, failure;
let chatCalls = 0, providerCalls = 0, reconnects = 0, cancellations = 0, aborted = false, cut = false;
let finishProvider = () => {}; let providerGate = new Promise(resolve => { finishProvider = resolve; });
try {
  store = new Store(join(directory, 'fixture.sqlite'));
  const project = store.createProject('Stop fixture');
  const conversation = store.createConversation(project.id, 'Stop fixture');
  const registry = new ModelRegistry([{ id: 'fixture', kind: 'local', baseUrl: 'http://127.0.0.1:1/v1' }],
    async (input, init) => {
      const url = String(input);
      if (url.endsWith('/models')) return Response.json({ data: [{ id: 'fixture-chat', capabilities: ['chat'] }] });
      if (url.endsWith('/chat/completions')) {
        providerCalls++;
        init?.signal?.addEventListener('abort', () => { aborted = true; }, { once: true });
        const encoder = new TextEncoder();
        return new Response(new ReadableStream({ async start(controller) {
          controller.enqueue(encoder.encode('data: {"choices":[{"index":0,"delta":{"content":"First "}}]}\n\n'));
          await providerGate;
          if (init?.signal?.aborted) return;
          controller.enqueue(encoder.encode('data: {"choices":[{"index":0,"delta":{"content":"second"}}]}\n\ndata: [DONE]\n\n'));
          controller.close();
        } }), { headers: { 'content-type': 'text/event-stream' } });
      }
      throw new Error('Unexpected fixture provider request');
    });
  app = createApi(store, token, registry, resolve(process.env.ECHA_CHAT_RECONNECT_WEB_DIR ?? 'web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const path = new URL(request.url).pathname;
    if (path.includes('/chat-runs/')) {
      if (request.method === 'POST') chatCalls++;
      if (request.method === 'GET') reconnects++;
      if (request.method === 'DELETE') cancellations++;
      const response = await api.fetch(request);
      if (request.method === 'POST' && !cut && response.body) {
        cut = true;
        const reader = response.body.getReader();
        return new Response(new ReadableStream({ async start(controller) {
          const first = await reader.read();
          if (first.value) controller.enqueue(first.value);
          await delay(100);
          controller.error(new Error('Simulated connection loss'));
          void reader.cancel().catch(() => {});
        } }), { status: response.status, headers: response.headers });
      }
      return response;
    }
    return api.fetch(request);
  } });
  if (!server.address()) await new Promise((ok, fail) => { server.once('listening', ok); server.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  page = await createPage(browser.client, origin, undefined, request => {
    if (!['POST', 'DELETE'].includes(request.method) || typeof request.url !== 'string') return false;
    const url = new URL(request.url);
    return url.origin === origin && (url.pathname.includes('/chat-runs/') ||
      url.pathname === `/v1/projects/${project.id}/conversations/${conversation.id}/messages`);
  });
  const client = browser.client, session = page.sessionId;
  const read = expression => evaluate(client, session, expression);
  async function waitFor(predicate, label, timeout = 20_000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { if (await predicate()) return; await delay(25); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector) {
    await waitFor(() => read(`Boolean(document.querySelector(${JSON.stringify(selector)}))`), selector);
    await read(`document.querySelector(${JSON.stringify(selector)}).click()`);
  }
  async function type(selector, text) {
    await waitFor(() => read(`Boolean(document.querySelector(${JSON.stringify(selector + ':not(:disabled)')}))`), selector);
    await read(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await client.send('Input.insertText', { text }, session);
  }
  await type('#api-token', token); await click('.unlock-card .primary-button');
  await waitFor(() => read('Boolean(document.querySelector("#workspace-chat") && !document.querySelector("#api-token"))'), 'connected');
  await click('#workspace-chat');
  await type('#message-draft', 'Verify reconnect without duplicate inference.');
  await click('.send-button');
  await waitFor(() => reconnects > 0, 'replay request');
  assert.equal(providerCalls, 1); assert.equal(chatCalls, 1);
  finishProvider();
  await waitFor(() => read('Boolean(document.querySelector("#workspace-chat") && !document.querySelector(".stop-button"))'), 'completed replay');
  const messages = store.listMessages(project.id, conversation.id);
  assert.equal(messages.filter(message => message.role === 'assistant').length, 1);
  assert.equal(messages.find(message => message.role === 'assistant').content, 'First second');
  assert.equal(providerCalls, 1);
  providerGate = new Promise(resolve => { finishProvider = resolve; });
  await type('#message-draft', 'Stop the second durable run.');
  await click('.send-button');
  await waitFor(() => providerCalls === 2, 'second provider start');
  await click('.stop-button');
  await waitFor(() => cancellations > 0 && aborted, 'scoped cancellation and provider abort');
  finishProvider();
  await waitFor(() => read('Boolean(document.querySelector("#message-draft:not(:disabled)"))'), 'composer after stop');
  assert.equal(store.listMessages(project.id, conversation.id).filter(message => message.role === 'assistant').length, 1);
  console.log(JSON.stringify({ passed: true, productionAssets: true, interruptedConnection: true,
    replayRequests: reconnects, startRequests: chatCalls, providerCalls, cancellations, providerAborted: aborted,
    provider: 'deterministic local fixture' }));

} catch (error) { failure = error; }
finally {
  finishProvider();
  const errors = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { await app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try {
    server.closeAllConnections?.();
    await new Promise((ok, fail) => server.close(error => error ? fail(error) : ok()));
  } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (!failure && errors.length) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
