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
const directory = await mkdtemp(join(tmpdir(), 'echa-mermaid-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Flowchart fixture');
  const conversation = store.createConversation(project.id, 'Flowchart conversation');
  store.addMessage(project.id, conversation.id, 'assistant', '```mermaid\nflowchart LR\n A[Start] --> B{Approved?}\n B -->|Yes| C[Ship]\n```\n\n```mermaid\nflowchart TD\n A --> B\n click A "https://example.com"\n```');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    await until(`document.querySelector(${JSON.stringify(selector)})`, selector);
    await read(`document.querySelector(${JSON.stringify(selector)}).click()`);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("document.querySelector('#workspace-chat')", 'workspace');
  await click('#workspace-chat');
  await until("document.querySelector('.message-text [aria-label=Flowchart] img')?.naturalWidth > 0", 'rendered flowchart');
  assert.equal(await read("document.querySelectorAll('.message-text [aria-label=Flowchart]').length"), 1);
  assert.equal(await read("document.querySelector('.message-text [aria-label=Flowchart] img').src.startsWith('blob:')"), true);
  assert.equal(await read("document.querySelectorAll('.message-text svg, .message-text foreignObject').length"), 0, 'SVG is never inserted into message DOM');
  assert.equal(await read("document.querySelector('.message-text pre')?.textContent.includes('click A')"), true, 'Unsafe diagram remains source text');
  await read("document.querySelector('.message-text [aria-label=Flowchart] button').click()");
  await until("document.querySelector('.message-text [aria-label=Flowchart] pre')?.textContent.includes('A[Start]')", 'source fallback');
  await read("(() => {navigator.clipboard.writeText=async text=>{window.__copiedDiagram=text;};document.querySelectorAll('.message-text [aria-label=Flowchart] button')[1].click()})()");
  await until("document.querySelector('.message-text [aria-label=Flowchart] [role=status]')?.textContent.includes('Source copied')", 'copy status');
  assert.match(await read<string>('window.__copiedDiagram'), /flowchart LR/u);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realGatewayAndSQLite: true,
    inertBlobImage: true, unsafeSourceFallback: true, sourceDisclosure: true, copy: true }));
} finally {
  page?.close(); await browser?.close(); app?.dispose();
  if (server) { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server;
    await new Promise<void>(done => local.close(() => done())); }
  store?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
