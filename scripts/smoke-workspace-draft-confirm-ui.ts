import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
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
const directory = await mkdtemp(join(tmpdir(), 'echa-draft-confirm-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  const workspace = join(directory, 'workspace'); await mkdir(join(workspace, 'src'), { recursive: true });
  await writeFile(join(workspace, 'src', 'answer.ts'), 'export const answer = 42;\n');
  const identity = await captureWorkspaceDirectoryIdentity(workspace); assert.ok(identity);
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Draft confirmation fixture'), task = store.createTask(project.id, 'Inspect source');
  const lease = store.claimTaskRunLease(project.id, task.id, { workspaceIdentity: identity }); assert.ok(lease);
  store.setTaskWorkspaceIdentity(project.id, task.id, identity);
  const registry = new ModelRegistry([]), token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve(process.env.ECHA_SMOKE_WEB_DIR ?? 'web/dist'), new Harness(store, registry, workspace, undefined, undefined, addon));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 35_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    await until(`document.querySelector(${JSON.stringify(selector)})`, selector);
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(e.disabled)return false;e.focus();e.click();return true})()`), true);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()"); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(project.id)})`, 'project');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('#workspace-developer'); await click(`[data-task-id="${task.id}"]`);
  await click('[aria-label="Open folder src"]');
  await until("document.activeElement?.getAttribute('aria-current') === 'location'", 'folder focus');
  await click('[aria-label="Open file answer.ts"]');
  await until("document.querySelector('.monaco-editor .inputarea')", 'Monaco input');
  await read("document.querySelector('.monaco-editor .inputarea').focus()");
  await client.send('Input.insertText', { text: 'edited ' }, session);
  await until("Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Discard draft')", 'dirty draft');
  const button = (label: string) => `Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(label)})`;
  await read(`(${button('Discard draft')}).focus(); (${button('Discard draft')}).click()`);
  await until("document.activeElement?.textContent === 'Keep draft'", 'safe confirmation focus');
  assert.equal(await read("!!document.querySelector('[aria-label=\"Discard file draft\"]')"), true);
  await read("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  await until(`document.activeElement === (${button('Discard draft')})`, 'cancel focus restored');
  await read(`(${button('Reload file')}).focus(); (${button('Reload file')}).click()`);
  await until("document.activeElement?.textContent === 'Keep draft'", 'reload confirmation');
  await read(`(${button('Discard and reload')}).click()`);
  await until(`!${button('Discard draft')} && !document.querySelector('[aria-label="Discard draft and reload file"]')`, 'draft discarded after reload');
  await until("document.body.textContent.includes('Saved workspace version')", 'saved state');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realEditor: true,
    explicitConfirmation: true, escapeRestoresFocus: true, reloadDiscardsAfterSuccess: true }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { await app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
