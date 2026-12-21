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

const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-assistant-save-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let registry: ModelRegistry | undefined, browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined, failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Assistant save retry fixture');
  const conversation = store.createConversation(project.id, 'Retry fixture');
  let inferences = 0;
  registry = new ModelRegistry([{ id: 'fixture-local', kind: 'local', baseUrl: 'http://127.0.0.1:12345/v1' }],
    (async (input, init) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture-model', capabilities: ['chat'] }] });
      assert.equal(JSON.parse(String(init?.body)).stream, true);
      inferences++;
      return new Response('data: {"choices":[{"index":0,"delta":{"content":"Fixture answer"}}]}\n\ndata: [DONE]\n\n',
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
  page = await createPage(browser.client, origin + '/', undefined, request => typeof request.url === 'string' &&
    request.url.startsWith(origin + '/v1/') && ['POST', 'PUT'].includes(String(request.method)));
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const e=document.querySelector(${JSON.stringify(selector)}); if(!e || e.disabled)return false; e.focus();e.click();return true; })()`), true);
  }
  await until('document.querySelector("#api-token")', 'unlock');
  await read('document.querySelector("#api-token").focus()');
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until(`document.querySelector("#workspace-chat") && document.querySelector("#project-context-select")?.value === ${JSON.stringify(project.id)}`, 'project');
  await click('#workspace-chat');
  await until('document.querySelector("#message-draft") && !document.querySelector("#message-draft").disabled', 'composer');

  // Lose only the first assistant save response, after the real gateway has
  // returned 201 and committed the SQLite transaction. Leave all other fetches intact.
  await read(`(() => {
    const original = window.fetch.bind(window);
    window.__assistantSaveAttempts = [];
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      let body;
      try { body = JSON.parse(init?.body); } catch {}
      if (!url.endsWith('/conversations/${conversation.id}/messages') || init?.method !== 'POST' || body?.role !== 'assistant') return original(input, init);
      const headers = new Headers(init.headers);
      const attempt = { key: headers.get('Idempotency-Key'), body: init.body, status: null };
      window.__assistantSaveAttempts.push(attempt);
      const response = await original(input, init);
      attempt.status = response.status;
      if (window.__assistantSaveAttempts.length === 1 && response.status === 201) {
        await response.text();
        throw new TypeError('Simulated lost save acknowledgment');
      }
      return response;
    };
  })()`);
  await read('document.querySelector("#message-draft").focus()');
  await client.send('Input.insertText', { text: 'Fixture question' }, session);
  await click('[aria-label="Send message"]');
  await until('window.__assistantSaveAttempts?.length === 2 && document.querySelector(".message-model-provenance")', 'retried persisted answer');
  const attempts = await read<Array<{ key: string | null; body: string; status: number }>>('window.__assistantSaveAttempts');
  assert.equal(attempts.length, 2);
  assert.ok(attempts[0]?.key);
  assert.equal(attempts[0]?.key, attempts[1]?.key);
  assert.equal(attempts[0]?.body, attempts[1]?.body);
  assert.deepEqual(attempts.map(attempt => attempt.status), [201, 201]);
  const messages = store.listMessages(project.id, conversation.id) ?? [];
  assert.equal(messages.filter(message => message.role === 'user').length, 1);
  assert.deepEqual(messages.filter(message => message.role === 'assistant').map(message => message.content), ['Fixture answer']);
  assert.equal(inferences, 1);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realGatewayAndSQLite: true,
    inferenceAdapter: 'deterministic', liveInference: false, lostCommittedResponse: true, sameKeyAndPayload: true,
    assistantMessages: 1, inferenceRequests: inferences }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); registry?.dispose(); } catch (error) { errors.push(error); }
  if (server) try {
    if ('closeAllConnections' in server) server.closeAllConnections();
    const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok()));
  } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
