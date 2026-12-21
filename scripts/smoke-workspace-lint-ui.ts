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
const directory = await mkdtemp(join(tmpdir(), 'echa-lint-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  const workspace = join(directory, 'workspace'); await mkdir(workspace);
  const source = join(workspace, 'sample.ts');
  await writeFile(source, 'export function sample(value: any) { debugger; return value == 1; }\n');
  const identity = await captureWorkspaceDirectoryIdentity(workspace); assert.ok(identity);
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Lint fixture'), other = store.createProject('Other fixture');
  const task = store.createTask(project.id, 'Inspect source lint');
  const lease = store.claimTaskRunLease(project.id, task.id, { workspaceIdentity: identity }); assert.ok(lease);
  store.setTaskWorkspaceIdentity(project.id, task.id, identity);
  const registry = new ModelRegistry([]), token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve(process.env.ECHA_SMOKE_WEB_DIR ?? 'web/dist'),
    new Harness(store, registry, workspace, undefined, undefined, addon));
  const path = `/v1/projects/${project.id}/tasks/${task.id}/workspace/lint`;
  const headers = { authorization: `Bearer ${token}` };
  assert.equal((await app.request(path, { method: 'POST' })).status, 401);
  assert.equal((await app.request(path.replace(project.id, other.id), { method: 'POST', headers })).status, 404);
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  // CDP denies mutations unless the smoke explicitly authorizes this exact route.
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`, undefined, request =>
    request.method === 'POST' && new URL(String(request.url)).pathname === path);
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
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()"); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(project.id)})`, 'project');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('#workspace-developer'); await click(`[data-task-id="${task.id}"]`);
  const panel = `document.querySelector('[aria-label="Workspace source lint"]')`;
  await until(panel, 'lint panel');
  const button = `(Array.from(${panel}.querySelectorAll('button')).find(e=>e.textContent==='Lint saved sources'))`;
  await read(`${button}.click()`);
  await until(`${panel}?.textContent.includes('Rule 90001') && ${panel}?.textContent.includes('Rule 90002')`, 'real lint diagnostics');
  assert.equal(await read(`${panel}.querySelector('[aria-label="Lint diagnostics"]')?.children.length`), 3);
  await read(`${panel}.querySelector('[aria-label="Lint diagnostics"] button').click()`);
  await until("document.querySelector('.developer-file-browser') && document.body.textContent.includes('sample.ts')", 'diagnostic navigation');
  await until("document.querySelector('[aria-label=\"Recent verification results\"]')?.textContent.includes('TypeScript lint')", 'lint evidence history');
  await writeFile(source, 'export const sample = 1;\n');
  await read(`${button}.click()`);
  await until(`${panel}?.textContent.includes('0 lint diagnostics')`, 'clean lint after change');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realNativeLint: true,
    diagnostics: true, editorNavigation: true, evidenceKind: 'lint', cleanResult: true, crossProjectDenied: true }));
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
