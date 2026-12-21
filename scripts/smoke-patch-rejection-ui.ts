import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { Store } from '../src/storage.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

const edge = join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe');
await access(edge);
const addon = loadNativeWorkspaceAddon(); assert.ok(addon, 'Native workspace support is required.');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-patch-reject-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  const workspace = join(directory, 'workspace'); await mkdir(workspace);
  const file = join(workspace, 'sample.ts'), original = 'export const value = 1;\n';
  await writeFile(file, original);
  const identity = await captureWorkspaceDirectoryIdentity(workspace); assert.ok(identity);
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Patch rejection fixture'), other = store.createProject('Other project');
  const task = store.createTask(project.id, 'Review a replacement');
  const registry = new ModelRegistry([]), token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'), new Harness(store, registry, workspace, undefined, undefined, addon));
  // API startup reconciles previously running tasks. Start this isolated fixture
  // after startup so it remains eligible for a proposal.
  store.transitionTask(project.id, task.id, task.revision, 'running');
  store.setTaskWorkspaceIdentity(project.id, task.id, identity);
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  browser = await launchIsolatedBrowser(edge);
  // The production CDP helper blocks mutations by default. Permit only the
  // exact isolated proposal actions exercised by this smoke.
  const allowedActions = new Set(['approve', 'reject']);
  page = await createPage(browser.client, base, undefined, request => {
    if (request.method !== 'POST' || typeof request.url !== 'string') return false;
    const url = new URL(request.url);
    const parts = url.pathname.split('/');
    return url.origin === base && !url.search && parts.length === 7 && parts[1] === 'v1' && parts[2] === 'projects' &&
      parts[3] === project.id && parts[4] === 'patch-proposals' && /^[a-f0-9-]{36}$/u.test(parts[5] ?? '') && allowedActions.has(parts[6] ?? '');
  });
  const client = browser.client, session = page.sessionId;
  const networkErrors: unknown[] = [];
  const offNetwork = client.onEvent(event => {
    if (event.sessionId === session && event.method === 'Network.loadingFailed') networkErrors.push(event.params);
  });
  await client.send('Network.enable', {}, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let attempt = 0; attempt < 100; attempt++) { if (await read<boolean>(expression)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}; page=${await read('JSON.stringify({title: document.title, body: document.body?.innerText.slice(0, 350), url: location.href})')}`);
  }
  const click = (selector: string) => read(`document.querySelector(${JSON.stringify(selector)})?.click()`);
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options ?? []).some(option => option.value === ${JSON.stringify(project.id)})`, 'project selector options');
  await read(`(() => { const e = document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(project.id)}); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(project.id)}`, 'project selected');
  await click('#workspace-developer');
  await until("!!document.querySelector('#developer-title')", 'developer workspace');
  const propose = async (content: string) => {
    const response = await fetch(`${base}/v1/projects/${project.id}/tasks/${task.id}/workspace/patch-proposals`, {
      method: 'POST', headers, body: JSON.stringify({ path: 'sample.ts', originalSha256: createHash('sha256').update(original).digest('hex'), content })
    });
    const body = await response.json() as { id: string; error?: string };
    assert.equal(response.status, 201, `Proposal failed: ${body.error ?? 'unknown'}`); return body;
  };
  const pending = await propose('export const value = 2;\n');
  const review = `section[aria-label="Workspace patch proposals"] button`;
  await until(`Array.from(document.querySelectorAll(${JSON.stringify(review)})).some(e => e.textContent.includes(${JSON.stringify(pending.id.slice(0, 8))}))`, 'pending proposal event');
  await click(review);
  await until("!!document.querySelector('section[aria-label=\"Patch proposal preview\"]')", 'pending preview');
  assert.equal(await read("document.querySelector('#developer-patch-after').textContent"), 'export const value = 2;\n');
  const button = (label: string) => `Array.from(document.querySelectorAll('button')).find(e => e.textContent.trim() === ${JSON.stringify(label)})`;
  await read(`${button('Reject proposal')}?.focus()`);
  assert.equal(await read(`document.activeElement === ${button('Reject proposal')}`), true);
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, session);
  await client.send('Input.dispatchKeyEvent', { type: 'char', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }, session);
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, session);
  await until("!document.querySelector('section[aria-label=\"Patch proposal preview\"]') && document.body.innerText.includes('Patch proposal rejected. No files were changed.')", 'pending rejection').catch(async error => {
    offNetwork();
    throw new Error(`${error.message}; network=${JSON.stringify(networkErrors.slice(-5))}; state=${await read('JSON.stringify({ alert: document.querySelector(\'[role=alert]\')?.textContent })')}`);
  });
  assert.equal(store.getPatchProposal(project.id, pending.id)?.state, 'rejected');
  assert.equal((await fetch(`${base}/v1/projects/${other.id}/patch-proposals/${pending.id}/reject`, { method: 'POST', headers })).status, 404);
  assert.equal(await readFile(file, 'utf8'), original);
  offNetwork();
  const approved = await propose('export const value = 3;\n');
  await until(`Array.from(document.querySelectorAll(${JSON.stringify(review)})).some(e => e.textContent.includes(${JSON.stringify(approved.id.slice(0, 8))}))`, 'second proposal event');
  await click(review);
  await until("!!document.querySelector('section[aria-label=\"Patch proposal preview\"]')", 'second preview');
  await read(`${button('Approve exact replacement')}?.click()`);
  await until(`!!(${button('Apply approved replacement')}) && !!(${button('Reject proposal')})`, 'approved preview actions');
  assert.equal(store.getPatchProposal(project.id, approved.id)?.state, 'approved');
  assert.equal(await read("document.querySelector('#developer-patch-after').textContent"), 'export const value = 3;\n');
  await read(`${button('Reject proposal')}?.click()`);
  await until("!document.querySelector('section[aria-label=\"Patch proposal preview\"]') && document.body.innerText.includes('Patch proposal rejected. No files were changed.')", 'approved rejection');
  assert.equal(store.getPatchProposal(project.id, approved.id)?.state, 'rejected');
  assert.equal((store.db.prepare("SELECT count(*) AS n FROM approvals WHERE project_id=? AND task_id=? AND revoked_at IS NOT NULL").get(project.id, task.id) as { n: number }).n, 1);
  assert.equal(await readFile(file, 'utf8'), original);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, pendingRejected: true, approvedRejected: true, approvalRevoked: true, projectIsolation: true, fileUnchanged: true }));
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
