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
const directory = await mkdtemp(join(tmpdir(), 'echa-evidence-selection-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  const workspace = join(directory, 'workspace'); await mkdir(workspace);
  await writeFile(join(workspace, 'answer.ts'), 'export const answer = 42;\n');
  await writeFile(join(workspace, 'answer.test.js'), 'import test from "node:test"; test("answer", () => {});\n');
  const identity = await captureWorkspaceDirectoryIdentity(workspace); assert.ok(identity);
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Evidence selection fixture'), task = store.createTask(project.id, 'Verify answer');
  const lease = store.claimTaskRunLease(project.id, task.id, { workspaceIdentity: identity }); assert.ok(lease);
  store.setTaskWorkspaceIdentity(project.id, task.id, identity);
  store.transitionTask(project.id, task.id, lease.task.revision, 'verifying');
  const registry = new ModelRegistry([]), token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve(process.env.ECHA_SMOKE_WEB_DIR ?? 'web/dist'), new Harness(store, registry, workspace, undefined, undefined, addon));
  const base = `/v1/projects/${project.id}/tasks/${task.id}/workspace`;
  const headers = { authorization: `Bearer ${token}` };
  assert.equal((await app.request(base + '/build', { method: 'POST', headers })).status, 200);
  assert.equal((await app.request(base + '/lint', { method: 'POST', headers })).status, 200);
  const testResponse = await app.request(base + '/test', { method: 'POST', headers });
  assert.equal(testResponse.status, 200, 'the real local Docker runner is required');
  const tests = await testResponse.json() as { exitCode: number; complete: boolean; scope: string };
  assert.equal(tests.exitCode, 0); assert.equal(tests.complete, true); assert.equal(tests.scope, 'all');
  const response = await app.request(base + '/independent-review', { method: 'POST', headers });
  assert.equal(response.status, 200);
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`, undefined, request =>
    request.method === 'POST' && [base + '/independent-review', `/v1/projects/${project.id}/tasks/${task.id}/verify`].includes(new URL(String(request.url)).pathname));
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
  const reviewButton = `Array.from(document.querySelector('[aria-label="Independent workspace review"]').querySelectorAll('button')).find(e=>e.textContent==='Review saved evidence')`;
  await until("document.querySelector('[aria-label=\"Independent workspace review\"]')", 'review panel');
  await read(`(${reviewButton}).click()`);
  const selection = `document.querySelector('[aria-label="Verification evidence selection"]')`;
  await until(`${selection} && ${selection}.querySelectorAll('select option').length === 6 && !${selection}.disabled`, 'available evidence');
  assert.equal(await read(`${selection}.querySelector('button').disabled`), true);
  for (const index of [0, 1, 2]) {
    await read(`(() => {const e=${selection}.querySelectorAll('select')[${index}];Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,e.options[1].value);e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  }
  await until(`!${selection}.querySelector('button').disabled`, 'explicit selections');
  await read(`(${selection}.querySelector('button')).click()`);
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline && store.getTask(project.id, task.id)?.state === 'verifying') await delay(100);
  const completed = store.getTask(project.id, task.id);
  if (completed?.state !== 'completed') {
    const notice = await read<string>(`Array.from(document.querySelectorAll('[role=alert], [role=status]')).map(e=>e.textContent).filter(Boolean).join(' | ').slice(0,1000)`);
    throw new Error('Verification did not complete: ' + completed?.state + ' / ' + notice);
  }
  assert.equal(completed?.state, 'completed');
  const receipt = store.db.prepare("SELECT payload FROM events WHERE scope_id=? AND type='task.workspace-verification-attested'").get(project.id) as { payload: string } | undefined;
  assert.ok(receipt); assert.equal((JSON.parse(receipt.payload) as { evidenceIds: string[] }).evidenceIds.length, 3);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realBuild: true, realReview: true,
    realLint: true, realIsolatedTests: true, explicitSelection: true, verificationSubmitted: true, completed: true }));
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
