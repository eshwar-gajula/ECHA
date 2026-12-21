import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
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
const directory = await mkdtemp(join(tmpdir(), 'echa-task-patch-reviews-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  const workspace = join(directory, 'workspace'); await mkdir(workspace);
  const identity = await captureWorkspaceDirectoryIdentity(workspace); assert.ok(identity);
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Task proposal fixture'), other = store.createProject('Foreign project');
  const registry = new ModelRegistry([]), token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'), new Harness(store, registry, workspace, undefined, undefined, addon));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`, headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const task = store.createTask(project.id, 'Review the complete patch list');
  store.transitionTask(project.id, task.id, task.revision, 'running');
  store.setTaskWorkspaceIdentity(project.id, task.id, identity);
  const original = 'export const value = 1;\n', updated = 'export const value = 2;\n';
  const originalSha256 = createHash('sha256').update(original).digest('hex');
  const ids: string[] = [];
  for (let i = 0; i < 120; i++) {
    const path = `sample-${String(i).padStart(3, '0')}.ts`;
    await writeFile(join(workspace, path), original);
    const response = await fetch(`${base}/v1/projects/${project.id}/tasks/${task.id}/workspace/patch-proposals`, {
      method: 'POST', headers, body: JSON.stringify({ path, originalSha256, content: updated })
    });
    const body = await response.json() as { id: string; error?: string };
    assert.equal(response.status, 201, body.error); ids.push(body.id);
  }
  const target = ids[0]!;
  const inboxResponse = await fetch(`${base}/v1/projects/${project.id}/inbox`, { headers });
  assert.equal(inboxResponse.status, 200);
  const inbox = await inboxResponse.json() as { items: Array<{ proposalId?: string }>; truncated: boolean };
  assert.equal(inbox.truncated, true); assert.equal(inbox.items.length, 100);
  assert.ok(!inbox.items.some(item => item.proposalId === target), 'Target must be outside the global inbox cap.');
  const foreign = await fetch(`${base}/v1/projects/${other.id}/tasks/${task.id}/patch-proposals`, { headers });
  assert.equal(foreign.status, 404);
  browser = await launchIsolatedBrowser(edge);
  page = await createPage(browser.client, base, undefined, request => {
    if (request.method !== 'POST' || typeof request.url !== 'string') return false;
    const url = new URL(request.url);
    return url.origin === base && !url.search && url.pathname === `/v1/projects/${project.id}/patch-proposals/${target}/reject`;
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let attempt = 0; attempt < 200; attempt++) { if (await read<boolean>(expression)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}; page=${await read('document.body?.innerText.slice(0,1000)')}`);
  }
  const click = (selector: string) => read(`document.querySelector(${JSON.stringify(selector)})?.click()`);
  const button = (label: string) => `Array.from(document.querySelectorAll('button')).find(e => e.textContent.trim() === ${JSON.stringify(label)})`;
  const press = (label: string) => read(`${button(label)}?.click()`);
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session); await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options ?? []).some(o => o.value === ${JSON.stringify(project.id)})`, 'project options');
  await read(`(() => { const e = document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(project.id)}); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(project.id)}`, 'project selected');
  await click('#workspace-tasks');
  const taskSelector = `.tasks-list-item[data-task-id="${task.id}"]`;
  await until(`!!document.querySelector(${JSON.stringify(taskSelector)})`, 'task list'); await click(taskSelector);
  const section = 'section[aria-label="Outstanding file proposals"]';
  await until(`!!document.querySelector(${JSON.stringify(section)}) && !!${button('Next proposals')}`, 'first proposal page');
  const count = () => read<number>(`document.querySelector(${JSON.stringify(section)}).querySelectorAll('li').length`);
  assert.equal(await count(), 50);
  await press('Next proposals');
  await until(`document.querySelector(${JSON.stringify(section)})?.textContent.includes('sample-050.ts')`, 'second proposal page');
  assert.equal(await count(), 50);
  await press('Next proposals');
  await until(`document.querySelector(${JSON.stringify(section)})?.textContent.includes('sample-100.ts')`, 'third proposal page');
  assert.equal(await count(), 20);
  await press('Previous proposals');
  await until(`document.querySelector(${JSON.stringify(section)})?.textContent.includes('sample-050.ts')`, 'previous proposal page');
  await press('Previous proposals');
  const targetSelector = `${section} button[aria-label=${JSON.stringify(`Review sample-000.ts, pending, proposal ${target.slice(0, 8)}`)}]`;
  await until(`!!document.querySelector(${JSON.stringify(targetSelector)})`, 'target proposal beyond inbox cap');
  await click(targetSelector);
  await until(`document.querySelector('#task-patch-after')?.textContent === ${JSON.stringify(updated)}`, 'native proposal preview');
  assert.equal(await read<string>("document.querySelector('#task-patch-before').textContent"), original);
  await press('Reject proposal');
  await until("!document.querySelector('section[aria-label=\"Patch proposal review\"]')", 'rejection');
  assert.equal(store.getPatchProposal(project.id, target)?.state, 'rejected');
  assert.equal(await readFile(join(workspace, 'sample-000.ts'), 'utf8'), original);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, proposals: ids.length,
    inboxCap: inbox.items.length, pages: [50, 50, 20], reviewedOutsideInbox: true, rejectedWithoutWrite: true, projectIsolation: true }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { await app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try {
    if ('closeAllConnections' in server) server.closeAllConnections();
    const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok()));
  } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) { if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`); else failure = new AggregateError(errors, 'Isolated cleanup failed'); }
}
if (failure) throw failure;
