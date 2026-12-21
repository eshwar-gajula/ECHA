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
const directory = await mkdtemp(join(tmpdir(), 'echa-provenance-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let registry: ModelRegistry | undefined, failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Provenance fixture');
  const conversation = store.createConversation(project.id, 'Provenance conversation');
  let inferenceRequests = 0;
  registry = new ModelRegistry([{ id: 'fixture-local', kind: 'local', baseUrl: 'http://127.0.0.1:12345/v1' }],
    (async (input, init) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture-model', capabilities: ['chat'] }] });
      const request = JSON.parse(String(init?.body)) as { stream: boolean };
      inferenceRequests++;
      assert.equal(request.stream, true);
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
  const origin = 'http://127.0.0.1:' + address.port;
  page = await createPage(browser.client, origin + '/', undefined, request => typeof request.url === 'string' &&
    request.url.startsWith(origin + '/v1/') && ['POST', 'PUT'].includes(String(request.method)));
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>('Boolean(' + expression + ')')) return; await delay(100); }
    throw new Error('Timed out waiting for ' + label);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>('(() => {const e=document.querySelector(' + JSON.stringify(selector) + ');if(!e || e.disabled)return false;e.focus();e.click();return true;})()'), true);
  }
  await until('document.querySelector("#api-token")', 'unlock');
  await read('document.querySelector("#api-token").focus()'); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until('document.querySelector("#workspace-chat") && document.querySelector("#project-context-select")?.value === ' + JSON.stringify(project.id), 'project');
  await click('#workspace-chat');
  await until('document.querySelector("#message-draft") && !document.querySelector("#message-draft").disabled', 'chat composer');
  await read('document.querySelector("#message-draft").focus()'); await client.send('Input.insertText', { text: 'Fixture question' }, session);
  await click('[aria-label="Send message"]');
  await until('document.querySelector(".message-model-provenance")?.textContent.includes("fixture-model")', 'persisted model label');
  const messages = store.listMessages(project.id, conversation.id) ?? [];
  assert.deepEqual(messages.at(-1)?.modelProvenance, { providerId: 'fixture-local', model: 'fixture-model', kind: 'local' });
  assert.equal(inferenceRequests, 1);
  await click('#workspace-home'); await until('document.querySelector("#home-title")', 'home');
  await click('#workspace-chat'); await until('document.querySelector(".message-model-provenance")?.textContent.includes("fixture-local")', 'reloaded label');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, inferenceAdapter: 'deterministic', liveInference: false,
    streamed: true, persisted: true, restoredAfterNavigation: true }));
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
