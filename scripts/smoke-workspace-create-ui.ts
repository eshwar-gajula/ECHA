import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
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
const directory = await mkdtemp(join(tmpdir(), 'echa-create-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  const workspace = join(directory, 'workspace'); await mkdir(workspace); await mkdir(join(workspace, 'src'));
  const identity = await captureWorkspaceDirectoryIdentity(workspace); assert.ok(identity);
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Create fixture'), task = store.createTask(project.id, 'Create file');
  const other = store.createTask(project.id, 'Other task');
  assert.ok(store.claimTaskRunLease(project.id, task.id)); store.setTaskWorkspaceIdentity(project.id, task.id, identity);
  assert.ok(store.claimTaskRunLease(project.id, other.id)); store.setTaskWorkspaceIdentity(project.id, other.id, identity);
  const registry = new ModelRegistry([]), token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'), new Harness(store, registry, workspace, undefined, undefined, addon));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`, undefined, request => {
    if (request.method !== 'POST' || typeof request.url !== 'string') return false;
    const url = new URL(request.url);
    return url.pathname === `/v1/projects/${project.id}/tasks/${task.id}/workspace/patch-proposals` ||
      new RegExp(`^/v1/projects/${project.id}/patch-proposals/[a-f0-9-]+/(approve|apply|rollback)$`, 'u').test(url.pathname);
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string) {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    const detail = await read<string>(`Array.from(document.querySelectorAll('[role="alert"], .developer-task-button[aria-pressed="true"], .developer-files-panel [role="status"], [aria-label="Patch proposal preview"], [aria-label="Propose a new file"]')).map(e=>e.textContent?.slice(0,400)).join(' | ').slice(0,1800)`);
    throw new Error('Timed out waiting for ' + expression + ' · ' + detail);
  }
  async function click(selector: string) {
    await until(`document.querySelector(${JSON.stringify(selector)})`);
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(e.disabled)return false;e.click();return true})()`), true);
  }
  async function input(selector: string, value: string) {
    await until(`document.querySelector(${JSON.stringify(selector)})`);
    await read(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await client.send('Input.insertText', { text: value }, session);
  }
  await input('#api-token', token); await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(project.id)})`);
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('#workspace-developer'); await click(`button.developer-task-button[data-task-id="${task.id}"]`);
  await click('button[aria-label="Open folder src"]');
  await until(`Array.from(document.querySelectorAll('button')).find(e=>e.textContent.trim()==='New file')`);
  await read(`Array.from(document.querySelectorAll('button')).find(e=>e.textContent.trim()==='New file').click()`);
  await input('#new-workspace-file', 'created.ts'); await input('#new-workspace-content', 'export const created = true;\n');
  await click(`button.developer-task-button[data-task-id="${other.id}"]`);
  await until(`!document.querySelector('[aria-label="Propose a new file"]')`);
  await click(`button.developer-task-button[data-task-id="${task.id}"]`);
  await until(`document.querySelector('#new-workspace-file')?.value === 'created.ts'`);
  assert.ok(await read<boolean>(`document.querySelector('[aria-label="Propose a new file"]')?.textContent.includes('Target directory · src')`));
  assert.equal(await read(`document.querySelector('#new-workspace-content')?.value`), 'export const created = true;\n');
  await click('[aria-label="Propose a new file"] button[type="submit"]');
  const button = (label: string) => `Array.from(document.querySelectorAll('button')).find(e=>e.textContent.trim()===${JSON.stringify(label)})`;
  await until(button('Approve exact replacement')); await read(`${button('Approve exact replacement')}.click()`);
  await until(button('Apply approved replacement')); await read(`${button('Apply approved replacement')}.click()`);
  await until(button('Rollback applied replacement'));
  assert.equal(await readFile(join(workspace, 'src', 'created.ts'), 'utf8'), 'export const created = true;\n');
  await read(`window.confirm = () => false`);
  await read(`${button('Rollback applied replacement')}.click()`);
  assert.equal(await readFile(join(workspace, 'src', 'created.ts'), 'utf8'), 'export const created = true;\n');
  await read(`window.confirm = () => true`);
  await read(`${button('Rollback applied replacement')}.click()`);
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && await readFile(join(workspace, 'src', 'created.ts'), 'utf8').then(() => true, () => false)) await delay(100);
  await assert.rejects(readFile(join(workspace, 'src', 'created.ts')), { code: 'ENOENT' });
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, scopedDraftRecovery: true, pinnedDirectory: true, nativeCreate: true, reviewAndApply: true, confirmedRollback: true }));
} finally {
  page?.close(); await browser?.close(); app?.dispose();
  if (server) { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok())); }
  store?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
