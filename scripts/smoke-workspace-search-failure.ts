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
const directory = await mkdtemp(join(tmpdir(), 'echa-search-failure-'));
const store = new Store(join(directory, 'echa.db'));
const project = store.createProject('Search failure fixture');
const task = store.createTask(project.id, 'Needle search task');
const token = randomBytes(32).toString('hex');
const app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
let fail = new Set(['chats', 'files', 'memories']);
const counts = { chats: 0, files: 0, memories: 0 };
const server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => {
  const url = new URL(request.url);
  const kind = url.pathname.endsWith('/conversations/search') ? 'chats' :
    url.pathname.endsWith('/knowledge/search') ? 'files' :
      url.pathname.endsWith('/memories') && url.searchParams.has('q') && url.searchParams.get('q') ? 'memories' : null;
  if (kind) {
    counts[kind]++;
    if (fail.has(kind)) return Response.json({ error: 'Fixture unavailable' }, { status: 503 });
  }
  return app.fetch(request);
} });
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  if (!server.address()) await new Promise<void>((ok, reject) => { server.once('listening', ok); server.once('error', reject); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, 'http://127.0.0.1:' + address.port + '/');
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error('Timed out: ' + label);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until("document.querySelector('.command-palette-trigger')", 'search trigger');
  await read("document.querySelector('.command-palette-trigger').click()");
  await until("document.activeElement?.id === 'command-palette-search'", 'search focus');
  await client.send('Input.insertText', { text: 'Needle search task' }, session);
  await until("document.querySelector('.workspace-search-results [role=status]')?.textContent.includes('3 sources are unavailable')", 'all remote sources unavailable');
  assert.equal(await read<number>("document.querySelectorAll('.workspace-search-results [role=alert]').length"), 3);
  await until(`document.querySelector('.workspace-search-results')?.textContent.includes(${JSON.stringify(task.objective)})`, 'task remains visible');
  fail = new Set(['files', 'memories']);
  await read("[...document.querySelectorAll('.workspace-search-results button')].find(x => x.textContent === 'Retry chats').click()");
  await until("document.querySelector('.workspace-search-results [role=status]')?.textContent.includes('2 sources are unavailable')", 'partial result');
  fail.clear();
  await read("[...document.querySelectorAll('.workspace-search-results button')].find(x => x.textContent === 'Retry files').click()");
  await read("[...document.querySelectorAll('.workspace-search-results button')].find(x => x.textContent === 'Retry memories').click()");
  await until("document.querySelector('.workspace-search-results [role=status]')?.textContent === '1 project match'", 'recovery');
  assert.equal(await read<number>("document.querySelectorAll('.workspace-search-results [role=alert]').length"), 0);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, controlledHttpFailures: true,
    allUnavailable: true, taskResultRetained: true, partialFailure: true, individualRetriesRecovered: true, counts }));
} finally {
  page?.close(); await browser?.close(); app.dispose();
  if ('closeAllConnections' in server) server.closeAllConnections();
  await new Promise<void>((ok, reject) => server.close(error => error ? reject(error) : ok()));
  store.close(); await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
