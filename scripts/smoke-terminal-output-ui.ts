import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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
const directory = await mkdtemp(join(tmpdir(), 'echa-terminal-ui-'));
process.env.ECHA_WORKSPACE_ROOT = directory;
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined;
let server: ReturnType<typeof serve> | undefined, browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined, failure: unknown;
let stage = 'fixture', resizeRequests = 0;
try {
  execFileSync('git', ['init', '--quiet', directory], { windowsHide: true, stdio: 'pipe' });
  const file = join(directory, 'fixture.txt');
  await writeFile(file, 'Synthetic terminal fixture.\n');
  const oid = execFileSync('git', ['-C', directory, 'hash-object', '-w', file], { windowsHide: true, encoding: 'utf8' }).trim();
  const secondOid = execFileSync('git', ['-C', directory, 'hash-object', '-w', '--stdin'], { input: 'Second synthetic object.\n', windowsHide: true, encoding: 'utf8' }).trim();
  store = new Store(join(directory, 'echa.db'));
  const project = store.createProject('Terminal UI smoke');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const response = await api.fetch(request);
    if (request.method === 'POST' && /\/terminal\/sessions\/[^/]+\/resize$/u.test(new URL(request.url).pathname) && response.ok) resizeRequests++;
    return response;
  } });
  const localServer = server;
  if (!localServer.address()) await new Promise<void>((ok, fail) => { localServer.once('listening', ok); localServer.once('error', fail); });
  const address = localServer.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin, undefined, request =>
    ['Fetch', 'XHR'].includes(String(request.resourceType)) && (request.method === 'GET' ||
      (request.method === 'POST' && request.url.startsWith(`${origin}/v1/projects/${project.id}/terminal/sessions`))));
  const client = browser.client, session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) { if (await read<boolean>(expression)) return; await delay(150); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const x = document.querySelector(${JSON.stringify(selector)}); if (!x || x.disabled) return false; x.click(); return true; })()`), true);
  }
  const button = (label: string) => `[...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(label)})`;
  async function clickText(label: string) {
    assert.equal(await read<boolean>(`(() => { const x = ${button(label)}; if (!x || x.disabled) return false; x.click(); return true; })()`), true);
  }
  stage = 'unlock';
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("!!document.querySelector('#workspace-developer') && !!document.querySelector('#project-context-select')", 'navigation');
  await read(`(() => { const x = document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(x,${JSON.stringify(project.id)}); x.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await click('#workspace-developer');
  stage = 'inspection';
  await until(`!!(${button('Start inspection')}) && !(${button('Start inspection')}).disabled`, 'start');
  await clickText('Start inspection');
  await until("!!document.querySelector('#developer-git-object-id') && !document.querySelector('#developer-git-object-id').disabled", 'object input');
  await until("!!document.querySelector('[aria-label=\"Git inspection output\"] .xterm')", 'xterm display');
  const expectsPty = (await import('../src/terminal-pty.js')).supportsTerminalGitPolicy();
  await read("document.querySelector('#developer-git-object-id').focus()");
  await client.send('Input.insertText', { text: `${oid}\n${secondOid}` }, session);
  await clickText('Inspect objects');
  await until(`document.querySelector('[aria-label="Git inspection output"] pre')?.textContent.includes(${JSON.stringify(oid + ' blob ')}) && document.querySelector('[aria-label="Git inspection output"] pre')?.textContent.includes(${JSON.stringify(secondOid + ' blob ')})`, 'both git object results');
  if (expectsPty) {
    const deadline = Date.now() + 10_000;
    while (!resizeRequests && Date.now() < deadline) await delay(100);
    assert.ok(resizeRequests > 0, 'ConPTY resize must succeed');
  }
  stage = 'fallback';
  await clickText('Use plain text output');
  await until(`document.querySelector('[aria-label="Plain text terminal output"]')?.textContent.includes(${JSON.stringify(oid)})`, 'plain output');
  await clickText('Use terminal display');
  await until("!!document.querySelector('[aria-label=\"Git inspection output\"] .xterm')", 'terminal restored');
  await clickText('Stop session');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realGit: true,
    xterm: true, plainFallback: true, restrictedObjectInput: true, batchGitResults: true,
    transport: expectsPty ? 'conpty' : 'pipes', successfulResizeRequests: resizeRequests }));
} catch (error) { failure = new Error(`Terminal UI smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error }); }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) { if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`); else failure = new AggregateError(errors, 'Isolated cleanup failed'); }
}
if (failure) throw failure;
