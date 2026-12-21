import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
import { prepareWorkspaceLocalFetch } from '../src/workspace-git-local-fetch.js';

const executable = discoverBrowserExecutable(), addon = loadNativeWorkspaceAddon();
assert.ok(executable); assert.ok(addon);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-fetch-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  const workspace = join(directory, 'workspace'), source = join(directory, 'source');
  await mkdir(workspace); await mkdir(source);
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, windowsHide: true, stdio: 'pipe' }).toString().trim();
  for (const cwd of [workspace, source]) {
    git(cwd, 'init', '-b', 'main');
    git(cwd, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-m', 'Initial');
  }
  await writeFile(join(workspace, 'unrelated.txt'), 'preserve');
  const identity = await captureWorkspaceDirectoryIdentity(workspace); assert.ok(identity);
  const { preview } = await prepareWorkspaceLocalFetch(identity, source, new AbortController().signal);
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Fetch fixture'), task = store.createTask(project.id, 'Fetch local source');
  store.transitionTask(project.id, task.id, task.revision, 'running'); store.setTaskWorkspaceIdentity(project.id, task.id, identity);
  process.env.ECHA_LOCAL_GIT_PROJECT_ID = project.id; process.env.ECHA_LOCAL_GIT_SOURCE = source;
  const registry = new ModelRegistry([]), token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'), new Harness(store, registry, workspace, undefined, undefined, addon));
  const application = app;
  let fetchError = '';
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async (...args) => {
    const response = await application.fetch(...args);
    if (!response.ok && new URL(args[0].url).pathname.includes('/git-local-fetch')) {
      const body = await response.clone().json().catch(() => null) as { error?: string } | null;
      fetchError = `${response.status} ${body?.error ?? 'unknown'}`;
    }
    return response;
  } });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  let approved = false, executed = false;
  const approvalPath = `/v1/projects/${project.id}/tasks/${task.id}/workspace/git-local-fetch-approvals`;
  const executePath = `/v1/projects/${project.id}/tasks/${task.id}/workspace/git-local-fetch`;
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`, undefined, request => {
    if (request.method !== 'POST' || typeof request.url !== 'string' || typeof request.postData !== 'string') return false;
    const url = new URL(request.url);
    if (url.origin !== `http://127.0.0.1:${address.port}` || url.search) return false;
    let body: { fingerprint?: string; approvalId?: string };
    try { body = JSON.parse(request.postData); } catch { return false; }
    if (!approved && url.pathname === approvalPath && body.fingerprint === preview.fingerprint) { approved = true; return true; }
    if (approved && !executed && url.pathname === executePath && /^[a-f0-9-]{36}$/u.test(body.approvalId ?? '')) { executed = true; return true; }
    return false;
  });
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
  const details = 'Array.from(document.querySelectorAll("details")).find(e=>e.querySelector("summary")?.textContent==="Approved local fetch")';
  const button = (label: string) => `Array.from((${details}).querySelectorAll('button')).find(e=>e.textContent===${JSON.stringify(label)})`;
  await until(details, 'local fetch disclosure'); await read(`(${details}).querySelector('summary').click()`);
  await until(`(${button('Approve this local fetch')}) && !(${button('Approve this local fetch')}).disabled`, 'preview');
  await read(`(${button('Approve this local fetch')}).click()`);
  await until(`(${button('Execute approved fetch')}) || (${details})?.querySelector('[role=alert]')?.textContent.includes('Approval failed')`, 'approval');
  assert.equal(await read<boolean>(`Boolean(${button('Execute approved fetch')})`), true,
    `Local fetch approval failed: ${fetchError}`);
  await read(`(${button('Execute approved fetch')}).click()`);
  await until(`(${details})?.textContent.includes('Tracking ref updated')`, 'fetch result');
  assert.equal(git(workspace, 'rev-parse', 'refs/remotes/echa-local/main'), git(source, 'rev-parse', 'HEAD'));
  assert.equal(await readFile(join(workspace, 'unrelated.txt'), 'utf8'), 'preserve');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realLocalFetch: true, approval: true, dirtyPreserved: true }));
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
