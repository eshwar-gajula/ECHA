import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { Store } from '../src/storage.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

const executable = discoverBrowserExecutable(), addon = loadNativeWorkspaceAddon();
assert.ok(executable); assert.ok(addon);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-file-drafts-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  const workspace = join(directory, 'workspace'); await mkdir(workspace);
  await writeFile(join(workspace, 'first.txt'), 'first saved'); await writeFile(join(workspace, 'second.txt'), 'second saved');
  const identity = await captureWorkspaceDirectoryIdentity(workspace); assert.ok(identity);
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Draft fixture'), task = store.createTask(project.id, 'Edit two files');
  const other = store.createTask(project.id, 'Another task');
  assert.ok(store.claimTaskRunLease(project.id, task.id)); store.setTaskWorkspaceIdentity(project.id, task.id, identity);
  assert.ok(store.claimTaskRunLease(project.id, other.id)); store.setTaskWorkspaceIdentity(project.id, other.id, identity);
  const registry = new ModelRegistry([]), token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'), new Harness(store, registry, workspace, undefined, undefined, addon));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`, undefined, request =>
    request.method === 'POST' && request.url === `http://127.0.0.1:${address.port}/v1/projects/${project.id}/tasks/${task.id}/workspace/patches`);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 35_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    await until(`document.querySelector(${JSON.stringify(selector)})`, selector);
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(e.disabled)return false;e.click();return true})()`), true);
  }
  async function edit(path: string, text: string) {
    const selector = `[data-file-path="${path}"] textarea`;
    await until(`document.querySelector(${JSON.stringify(selector)})`, 'Monaco input');
    await read(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 }, session);
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 }, session);
    await client.send('Input.insertText', { text }, session);
    await until(`Array.from(document.querySelectorAll('[aria-label="Unsaved file drafts"] button')).some(e=>e.textContent.trim()===${JSON.stringify(path)})`, 'draft retained');
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()"); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(project.id)})`, 'project');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('#workspace-developer'); await click(`button.developer-task-button[data-task-id="${task.id}"]`);
  await click('[aria-label="Open file first.txt"]'); await edit('first.txt', ' edited');
  await click('[aria-label="Open file second.txt"]'); await edit('second.txt', ' edited');
  await until("document.querySelectorAll('[aria-label=\"Unsaved file drafts\"] button').length===2", 'two drafts');
  await click(`button.developer-task-button[data-task-id="${other.id}"]`);
  await until("!document.querySelector('[aria-label=\"Unsaved file drafts\"]')", 'other task has no drafts');
  await click(`button.developer-task-button[data-task-id="${task.id}"]`);
  await until("document.querySelectorAll('[aria-label=\"Unsaved file drafts\"] button').length===2", 'drafts restored after task switch');
  await click('[aria-label="Open draft first.txt"]');
  await until("document.querySelector('[data-file-path=\"first.txt\"]') && document.querySelector('.developer-file-footer')?.textContent.includes('Unsaved local draft')", 'restored first draft');
  assert.equal(await readFile(join(workspace, 'first.txt'), 'utf8'), 'first saved');
  assert.equal(await readFile(join(workspace, 'second.txt'), 'utf8'), 'second saved');
  await click('.developer-file-editor-actions button:first-child');
  await click('[aria-label="Discard file draft"] button');
  await until("document.querySelectorAll('[aria-label=\"Unsaved file drafts\"] button').length===1", 'discard first only');
  assert.equal(await read("!!document.querySelector('[aria-label=\"Open draft second.txt\"]')"), true);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, nativeWorkspace: true,
    realGatewaySQLite: true, multipleDrafts: true, taskSwitchRetention: true, restoreDraft: true, discardScoped: true, savedFilesUnchanged: true }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
