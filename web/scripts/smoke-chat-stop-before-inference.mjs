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
const directory = await mkdtemp(join(tmpdir(), 'echa-chat-stop-'));
const token = randomBytes(32).toString('hex');
let store, app, server, browser, page, failure;
let releaseSave = () => {}, saved = false, holdNextSave = true, chatCalls = 0, providerCalls = 0;
try {
  store = new Store(join(directory, 'fixture.sqlite'));
  const project = store.createProject('Stop fixture');
  const conversation = store.createConversation(project.id, 'Stop fixture');
  const registry = new ModelRegistry([{ id: 'fixture', kind: 'local', baseUrl: 'http://127.0.0.1:1/v1' }],
    async input => {
      const url = String(input);
      if (url.endsWith('/models')) return Response.json({ data: [{ id: 'fixture-chat', capabilities: ['chat'] }] });
      if (url.endsWith('/chat/completions')) {
        providerCalls++;
        return new Response('data: {"choices":[{"index":0,"delta":{"content":"Fixture reply"}}]}\n\ndata: [DONE]\n\n',
          { headers: { 'content-type': 'text/event-stream' } });
      }
      throw new Error('Unexpected fixture provider request');
    });
  app = createApi(store, token, registry, resolve(process.env.ECHA_CHAT_STOP_WEB_DIR ?? 'web/dist'));
  const api = app;
  let saveGate = new Promise(resolve => { releaseSave = resolve; });
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const path = new URL(request.url).pathname;
    if (request.method === 'POST' && path === '/v1/chat/stream') chatCalls++;
    if (request.method === 'POST' && path === `/v1/projects/${project.id}/conversations/${conversation.id}/messages` && holdNextSave) {
      const body = await request.clone().json();
      if (body.role === 'user') {
        holdNextSave = false;
        const response = await api.fetch(request);
        assert.equal(response.status, 201);
        saved = true;
        await saveGate;
        return response;
      }
    }
    return api.fetch(request);
  } });
  if (!server.address()) await new Promise((ok, fail) => { server.once('listening', ok); server.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  page = await createPage(browser.client, origin, undefined, request => {
    if (request.method !== 'POST' || typeof request.url !== 'string') return false;
    const url = new URL(request.url);
    return url.origin === origin && (url.pathname === '/v1/chat/stream' ||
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
  await type('#message-draft', 'Stop while the user message save is pending.');
  await click('.send-button');
  await waitFor(() => saved, 'persisted user message');
  assert.equal(chatCalls, 0); assert.equal(providerCalls, 0);
  await click('.stop-button');
  releaseSave();
  await waitFor(() => read('Boolean(document.querySelector(".send-button:not(:disabled)") || document.querySelector("#message-draft:not(:disabled)"))'), 'composer after Stop');
  // Give any incorrectly scheduled stream enough time to reach the API/provider.
  await delay(750);
  assert.equal(chatCalls, 0, 'No chat request may start after Stop during save');
  assert.equal(providerCalls, 0, 'No provider inference may start after Stop during save');
  const messages = store.listMessages(project.id, conversation.id);
  assert.equal(messages.filter(message => message.role === 'user').length, 1);
  assert.equal(messages.filter(message => message.role === 'assistant').length, 0);
  // Positive control ensures this fixture would observe a real chat and provider call.
  await type('#message-draft', 'Verify the local provider fixture works.');
  await click('.send-button');
  await waitFor(() => providerCalls > 0, 'positive-control inference');
  await waitFor(() => read('Boolean(document.querySelector("#workspace-chat") && !document.querySelector(".stop-button"))'), 'positive-control completion');
  assert.equal(chatCalls, 1); assert.equal(providerCalls, 1);
  // Hold a second committed save, disconnect, and reconnect before releasing its response.
  saved = false; holdNextSave = true;
  saveGate = new Promise(resolve => { releaseSave = resolve; });
  await type('#message-draft', 'Disconnect while the user message save is pending.');
  await click('.send-button');
  await waitFor(() => saved, 'second persisted user message');
  await click('[aria-label="Disconnect and clear token"]');
  await waitFor(() => read('Boolean(document.querySelector("#api-token"))'), 'disconnected');
  await type('#api-token', token); await click('.unlock-card .primary-button');
  await waitFor(() => read('Boolean(document.querySelector("#workspace-chat") && !document.querySelector("#api-token"))'), 'reconnected');
  releaseSave();
  await delay(750);
  assert.equal(chatCalls, 1, 'Disconnected save must not start inference in the new session');
  assert.equal(providerCalls, 1);
  const afterDisconnect = store.listMessages(project.id, conversation.id);
  assert.equal(afterDisconnect.filter(message => message.role === 'user').length, 3);
  assert.equal(afterDisconnect.filter(message => message.role === 'assistant').length, 1);
  await click('#workspace-chat');
  await waitFor(() => read('Boolean(document.querySelector("#message-draft:not(:disabled)"))'), 'new session composer');
  assert.equal(await read('document.querySelector("#message-draft").value'), '');
  console.log(JSON.stringify({ passed: true, productionAssets: true, savedBeforeStop: true,
    cancelledChatRequests: 0, cancelledProviderRequests: 0, positiveControlChatRequests: 1,
    positiveControlProviderRequests: 1, disconnectReconnectAdditionalChatRequests: chatCalls - 1,
    disconnectReconnectAdditionalProviderRequests: providerCalls - 1, provider: 'deterministic local fixture' }));
} catch (error) { failure = error; }
finally {
  releaseSave();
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
