import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
const directory = await mkdtemp(join(tmpdir(), 'echa-git-history-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  const workspace = join(directory, 'workspace'); await mkdir(workspace);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: workspace, windowsHide: true, stdio: 'pipe' }).toString().trim();
  git('init', '-b', 'main');
  await writeFile(join(workspace, 'app.ts'), 'export const value = 1;\n');
  git('add', 'app.ts');
  for (let i = 0; i < 23; i++) git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-m', `Change ${i}`);
  const identity = await captureWorkspaceDirectoryIdentity(workspace); assert.ok(identity);
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('History fixture'), task = store.createTask(project.id, 'Inspect history');
  store.transitionTask(project.id, task.id, task.revision, 'running'); store.setTaskWorkspaceIdentity(project.id, task.id, identity);
  const registry = new ModelRegistry([]), token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'), new Harness(store, registry, workspace, undefined, undefined, addon));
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
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(e.disabled)return false;e.click();return true})()`), true);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()"); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(project.id)})`, 'project');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('#workspace-developer'); await click(`[data-task-id="${task.id}"]`);
  const details = 'Array.from(document.querySelectorAll("details")).find(e=>e.querySelector("summary")?.textContent==="Repository history")';
  await until(details, 'history disclosure'); await read(`${details}.querySelector('summary').click()`);
  await until("document.querySelector('[aria-label=\"Repository commits\"]')?.textContent.includes('Change 22')", 'first page');
  const button = (label: string) => `Array.from((${details}).querySelectorAll('button')).find(e=>e.textContent===${JSON.stringify(label)})`;
  await read(`${button('Next commits')}.click()`);
  await until("document.querySelector('[aria-label=\"Repository commits\"]')?.textContent.includes('Change 0')", 'second page');
  assert.equal(await read(`${button('Next commits')}.disabled`), true);
  await read(`Array.from(document.querySelector('[aria-label="Repository commits"]').querySelectorAll('button')).at(-1).click()`);
  await until("document.querySelector('[aria-label=\"Commit changed files\"]')?.textContent.includes('app.ts')", 'root commit changed file');
  assert.match(await read<string>("document.querySelector('[aria-label=\"Commit changed files\"]').textContent"), /Root commit.*app\.ts.*Added/u);
  await read(`(${button('Inspect historical diff')}).click()`);
  await until("document.querySelector('[aria-label=\"Historical diff lines\"]')?.textContent.includes('export const value = 1;')", 'historical blob diff');
  assert.match(await read<string>("document.querySelector('[aria-label=\"Historical diff lines\"]').textContent"), /added.*new 1.*export const value = 1;/u);
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-m', 'New head');
  await read(`${button('Previous commits')}.click()`);
  await until(`(${details}).querySelector('[role=alert]')`, 'changed HEAD warning');
  await read(`${button('Refresh history')}.click()`);
  await until("document.querySelector('[aria-label=\"Repository commits\"]')?.textContent.includes('New head')", 'refreshed HEAD');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realGit: true, pagination: true, headFence: true, refresh: true, commitFiles: true, historicalDiff: true }));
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
