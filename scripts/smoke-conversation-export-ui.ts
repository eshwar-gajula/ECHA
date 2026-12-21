import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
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
const directory = await mkdtemp(join(tmpdir(), 'echa-conversation-export-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown, release = () => {}, hold = false, held = false;
let gate = Promise.resolve();
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Export fixture');
  const conversation = store.createConversation(project.id, 'Export conversation');
  const temporary = store.createConversation(project.id, 'Temporary export fixture', null, true);
  for (let i = 0; i < 55; i++) store.addMessage(project.id, conversation.id, 'user', `Saved message ${i}`);
  store.addMessage(project.id, temporary.id, 'user', 'Temporary content');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve(process.env.ECHA_EXPORT_WEB_DIR ?? 'web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const path = new URL(request.url).pathname;
    if (hold && request.method === 'GET' && path === `/v1/projects/${project.id}/conversations/${conversation.id}/messages`) {
      hold = false; held = true; await gate;
    }
    return api.fetch(request);
  } });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(predicate: () => Promise<boolean> | boolean, label: string) {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) { if (await predicate()) return; await delay(50); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    await until(() => read<boolean>(`Boolean(document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled)`), selector);
    await read(`document.querySelector(${JSON.stringify(selector)}).click()`);
  }
  const button = (label: string) => `[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(label)})`;
  async function clickText(label: string) {
    await until(() => read<boolean>(`Boolean(${button(label)})`), label);
    await read(`(${button(label)}).click()`);
  }
  await client.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory, eventsEnabled: true });
  await until(() => read<boolean>('Boolean(document.querySelector("#api-token"))'), 'unlock');
  await read('document.querySelector("#api-token").focus()');
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card .primary-button');
  await click('#workspace-chat');
  await until(() => read<boolean>(`Boolean(${button('Export chat')})`), 'export control');
  // Hold a real export page, then cancel before it can reach the browser.
  gate = new Promise<void>(ok => { release = ok; }); hold = true;
  await clickText('Export chat');
  await until(() => held, 'held export request');
  await clickText('Cancel export');
  release();
  await until(() => read<boolean>('document.body.textContent.includes("Conversation export cancelled.")'), 'cancel status');
  assert.equal((await readdir(directory)).filter(name => name.endsWith('.json')).length, 0);
  await clickText('Export chat');
  let downloaded = '';
  await until(async () => {
    const names = await readdir(directory);
    downloaded = names.find(name => name.endsWith('.json')) ?? '';
    return Boolean(downloaded);
  }, 'download');
  const payload = JSON.parse(await readFile(join(directory, downloaded), 'utf8')) as {
    format: string; version: number; conversation: { id: string; projectId: string }; messages: Array<{ content: string; conversationId: string }>;
  };
  assert.equal(payload.format, 'echa-conversation'); assert.equal(payload.version, 1);
  assert.equal(payload.conversation.id, conversation.id); assert.equal(payload.conversation.projectId, project.id);
  assert.equal(payload.messages.length, 55);
  assert.ok(payload.messages.every(message => message.conversationId === conversation.id && message.content !== 'Temporary content'));
  assert.ok(payload.messages.some(message => message.content === 'Saved message 0'));
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, messages: 55, cancelled: true, scoped: true }));
} catch (error) { failure = error; }
finally {
  release();
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { await app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { server.closeAllConnections?.(); const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (!failure && errors.length) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
