import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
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

// Production assets, real HTTP, SQLite, native workspace inspection and Edge CDP.
// The task is prepared deterministically without invoking a model.
const executable = discoverBrowserExecutable(), addon = loadNativeWorkspaceAddon();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
assert.ok(addon, 'The native workspace addon is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-workspace-receipt-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  const workspace = join(directory, 'workspace');
  await mkdir(workspace);
  const source = 'export const answer = 42;\n';
  await writeFile(join(workspace, 'answer.ts'), source);
  const identity = await captureWorkspaceDirectoryIdentity(workspace); assert.ok(identity);
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Receipt fixture'), other = store.createProject('Other fixture');
  const task = store.createTask(project.id, 'Verify workspace answer');
  const lease = store.claimTaskRunLease(project.id, task.id, { workspaceIdentity: identity }); assert.ok(lease);
  const running = lease.task;
  store.setTaskWorkspaceIdentity(project.id, task.id, identity);
  const claims = [{ kind: 'workspace.readText' as const, path: 'answer.ts', sha256: createHash('sha256').update(source).digest('hex') }];
  store.setTaskWorkspaceCompletionEvidence(project.id, task.id, 'Read answer.ts', claims);
  store.transitionTask(project.id, task.id, running.revision, 'verifying');
  const registry = new ModelRegistry([]), token = randomBytes(32).toString('hex');
  const harness = new Harness(store, registry, workspace, undefined, undefined, addon);
  app = createApi(store, token, registry, resolve('web/dist'), harness);
  const api = app;
  const verifyPath = `/v1/projects/${project.id}/tasks/${task.id}/verify`;
  const receiptPath = `/v1/projects/${project.id}/tasks/${task.id}/workspace-verification-receipt`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const response = await api.request(verifyPath, { method: 'POST', headers, body: JSON.stringify({ evidence: 'Reviewed the saved answer source.', claims }) });
  assert.equal(response.status, 200);
  const completed = await response.json() as { state: string; revision: number };
  assert.equal(completed.state, 'completed');
  assert.equal((await api.request(receiptPath)).status, 401);
  assert.equal((await api.request(receiptPath.replace(project.id, other.id), { headers })).status, 404);
  const receiptResponse = await api.request(receiptPath, { headers });
  assert.equal(receiptResponse.status, 200);
  const receipt = await receiptResponse.json() as { taskId: string; completedRevision: number; attestation: { sourceSha256: string } };
  assert.equal(receipt.taskId, task.id); assert.equal(receipt.completedRevision, completed.revision);
  assert.match(receipt.attestation.sourceSha256, /^[a-f0-9]{64}$/u);
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const localServer = server;
  if (!localServer.address()) await new Promise<void>((ok, fail) => { localServer.once('listening', ok); localServer.once('error', fail); });
  const address = localServer.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}`, undefined, request =>
    request.method === 'GET' && new URL(String(request.url)).pathname === receiptPath);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let attempt = 0; attempt < 300; attempt++) { if (await read<boolean>(expression)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  const visible = (selector: string) => `(() => { const e = document.querySelector(${JSON.stringify(selector)}); return !!e && e.getClientRects().length > 0; })()`;
  await until(visible('#api-token'), 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(project.id)})`, 'project option');
  await read(`(() => { const e = document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(project.id)}); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(project.id)}`, 'project selected');
  await read("document.querySelector('#workspace-tasks').click()");
  await until(visible(`[data-task-id="${task.id}"]`), 'task list');
  await read(`document.querySelector('[data-task-id="${task.id}"]').click()`);
  await until(visible('[aria-label="Workspace verification receipt"]'), 'receipt panel');
  await read("document.querySelector('[aria-label=\"Workspace verification receipt\"] button').click()");
  await until(`document.querySelector('[aria-label="Workspace verification receipt"]')?.textContent.includes(${JSON.stringify(receipt.attestation.sourceSha256)})`, 'receipt fingerprint');
  assert.equal(await read("document.querySelector('[aria-label=\"Workspace verification receipt\"]').textContent.includes('historical review')"), true);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realNativeVerification: true,
    authenticatedReceipt: true, crossProjectDenied: true, receiptDisplayed: true, modelInference: false }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try {
    if ('closeAllConnections' in server) server.closeAllConnections();
    const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok()));
  } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) { if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`); else failure = new AggregateError(errors, 'Isolated cleanup failed'); }
}
if (failure) throw failure;
