import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { createPage, evaluate, launchIsolatedBrowser, terminateWindowsProfileProcesses } from '../src/cdp.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

// Requires built production web assets. Uses only a synthetic local folder and isolated database.
const executable = discoverBrowserExecutable(); assert.ok(executable);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-refresh-ui-'));
const previousRoot = process.env.ECHA_WORKSPACE_ROOT;
process.env.ECHA_WORKSPACE_ROOT = directory;
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  const workspace = join(directory, 'workspace'); await mkdir(workspace);
  await writeFile(join(workspace, 'guide.md'), '# Local guide\nA synthetic knowledge refresh fixture.\n');
  store = new Store(join(directory, 'state.sqlite'));
  const project = store.createProject('Refresh status smoke'), other = store.createProject('Unrelated project');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  if (!server.address()) await new Promise<void>((ok, fail) => { server!.once('listening', ok); server!.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const sync = await fetch(`${origin}/v1/projects/${project.id}/knowledge/sync`, {
    method: 'POST', headers, body: JSON.stringify({ workspaceRoot: workspace })
  });
  assert.equal(sync.status, 200);
  const refreshPath = `/v1/projects/${project.id}/knowledge/refresh`;
  const status = async (projectId = project.id) => {
    const response = await fetch(`${origin}/v1/projects/${projectId}/knowledge/refresh`, { headers });
    assert.equal(response.status, 200);
    return await response.json() as { enabled: boolean; state: string; lastSuccessfulScan: string | null; nextAttempt: string | null };
  };
  assert.equal((await status()).state, 'disabled');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin, undefined, request => {
    const url = new URL(request.url);
    return ['Fetch', 'XHR'].includes(String(request.resourceType)) && url.origin === origin &&
      (request.method === 'GET' || (['POST', 'DELETE'].includes(request.method) && url.pathname === refreshPath));
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string, timeout = 120_000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(200); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  const button = (label: string) => `[...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(label)})`;
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()"); await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until(`Array.from(document.querySelector('#project-context-select')?.options ?? []).some(e => e.value === ${JSON.stringify(project.id)})`, 'project');
  await read(`(() => { const e = document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)}); e.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await until("document.querySelector('#workspace-settings')", 'settings navigation');
  await read("document.querySelector('#workspace-settings').click()");
  await until(button('Approve background refresh'), 'approval control');
  await read(`${button('Approve background refresh')}.click()`);
  await until(button('Disable background refresh'), 'enabled control');
  assert.equal((await status()).enabled, true);
  assert.equal((await status(other.id)).enabled, false);
  const deadline = Date.now() + 120_000;
  let scanned = await status();
  while (!scanned.lastSuccessfulScan && Date.now() < deadline) { await delay(1000); scanned = await status(); }
  assert.equal(scanned.state, 'ready'); assert.ok(scanned.lastSuccessfulScan); assert.ok(scanned.nextAttempt);
  assert.ok(Date.parse(scanned.nextAttempt) > Date.parse(scanned.lastSuccessfulScan));
  // Remount the settings workspace to fetch the latest status immediately.
  await read("document.querySelector('#workspace-home').click()");
  await until("document.querySelector('#workspace-settings')", 'settings');
  await read("document.querySelector('#workspace-settings').click()");
  await until("document.querySelector('.knowledge-refresh-controls')?.textContent.includes('Last successful scan')", 'last scan rendered');
  const times = await read<string[]>("Array.from(document.querySelectorAll('.knowledge-refresh-controls time')).map(x => x.dateTime)");
  assert.deepEqual(times, [scanned.lastSuccessfulScan, scanned.nextAttempt]);
  await read(`${button('Disable background refresh')}.click()`);
  await until(button('Approve background refresh'), 'disabled control');
  assert.equal((await status()).enabled, false);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    realLocalScan: true, timestampsMatchApi: true, projectIsolation: true, disabled: true }));
} finally {
  page?.close(); await browser?.close();
  if (browser) {
    const profile = await realpath(browser.profileDir).catch(() => undefined);
    if (profile) {
      assert.equal(dirname(profile), await realpath(tmpdir())); assert.ok(basename(profile).startsWith('echa-cdp-'));
      await terminateWindowsProfileProcesses(profile, executable);
      await rm(profile, { recursive: true, force: true, maxRetries: 40, retryDelay: 500 });
    }
  }
  await app?.dispose();
  if (server) { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server;
    await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); }
  store?.close();
  if (previousRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previousRoot;
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
