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
const directory = await mkdtemp(join(tmpdir(), 'echa-patch-recovery-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  const workspace = join(directory, 'workspace'); await mkdir(workspace);
  const identity = await captureWorkspaceDirectoryIdentity(workspace); assert.ok(identity);
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Recovery fixture'), other = store.createProject('Other project');
  const registry = new ModelRegistry([]), token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'), new Harness(store, registry, workspace, undefined, undefined, addon));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`, headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  const original = 'export const value = 1;\n', updated = 'export const value = 2;\n', divergent = 'export const value = 3;\n';
  type Fixture = { id: string; title: string; file: string; state: 'applying' | 'rolling-back'; observed: string; expected: 'approved' | 'applied' | 'rolled-back' };
  const fixtures: Fixture[] = [];
  async function seed(title: string, path: string, state: Fixture['state'], observed: string, expected: Fixture['expected'], settled = true) {
    const file = join(workspace, path); await writeFile(file, original);
    const task = store!.createTask(project.id, title);
    store!.transitionTask(project.id, task.id, task.revision, 'running');
    store!.setTaskWorkspaceIdentity(project.id, task.id, identity!);
    const response = await fetch(`${base}/v1/projects/${project.id}/tasks/${task.id}/workspace/patch-proposals`, {
      method: 'POST', headers, body: JSON.stringify({ path, originalSha256: hash(original), content: updated })
    });
    const body = await response.json() as { id: string; error?: string };
    assert.equal(response.status, 201, body.error); const id = body.id;
    const approve = await fetch(`${base}/v1/projects/${project.id}/patch-proposals/${id}/approve`, { method: 'POST', headers });
    assert.equal(approve.status, 201);
    const applying = store!.claimPatchOperation(project.id, id, 'approved', 'applying');
    let operation = applying;
    if (state === 'rolling-back') {
      store!.setPatchProposalApplied(project.id, id, 'native-fixture');
      operation = store!.claimPatchOperation(project.id, id, 'applied', 'rolling-back');
    }
    // Model the bytes left by an interrupted operation before invoking recovery.
    await writeFile(file, observed);
    if (settled) store!.settlePatchOperation(project.id, id, operation);
    fixtures.push({ id, title, file, state, observed, expected });
    return fixtures.at(-1)!;
  }
  await seed('Apply original remains', 'apply-original.ts', 'applying', original, 'approved');
  await seed('Apply update exists', 'apply-updated.ts', 'applying', updated, 'applied');
  await seed('Rollback original exists', 'rollback-original.ts', 'rolling-back', original, 'rolled-back');
  await seed('Rollback update remains', 'rollback-updated.ts', 'rolling-back', updated, 'applied');
  const unresolved = await seed('Divergent file review', 'divergent.ts', 'applying', divergent, 'approved');
  const active = await seed('Active operation review', 'active.ts', 'applying', original, 'approved', false);

  browser = await launchIsolatedBrowser(edge);
  page = await createPage(browser.client, base, undefined, request => {
    if (request.method !== 'POST' || typeof request.url !== 'string') return false;
    const url = new URL(request.url), parts = url.pathname.split('/');
    return url.origin === base && !url.search && parts.length === 7 && parts[1] === 'v1' && parts[2] === 'projects' &&
      parts[3] === project.id && parts[4] === 'patch-proposals' && fixtures.some(f => f.id === parts[5]) && parts[6] === 'reconcile';
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let attempt = 0; attempt < 150; attempt++) { if (await read<boolean>(expression)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}; page=${await read('JSON.stringify({body:document.body?.innerText.slice(0,600), alert:document.querySelector(\'[role=alert]\')?.textContent})')}`);
  }
  const click = (selector: string) => read(`document.querySelector(${JSON.stringify(selector)})?.click()`);
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session); await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options ?? []).some(o => o.value === ${JSON.stringify(project.id)})`, 'project options');
  await read(`(() => { const e = document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(project.id)}); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(project.id)}`, 'project selected');
  const button = (label: string) => `Array.from(document.querySelectorAll('button')).find(e => e.textContent.trim() === ${JSON.stringify(label)})`;
  async function openRecovery(fixture: Fixture) {
    await click('#workspace-inbox');
    const selector = `button[aria-label=${JSON.stringify('Review: ' + fixture.title)}]`;
    await until(`!!document.querySelector(${JSON.stringify(selector)})`, fixture.title + ' in Inbox');
    await click(selector);
    await until("!!document.querySelector('section[aria-label=\"File operation recovery\"]')", 'recovery panel');
    assert.ok(await read<boolean>(`document.querySelector('section[aria-label="File operation recovery"]').textContent.includes(${JSON.stringify(fixture.state === 'applying' ? 'apply outcome' : 'rollback outcome')})`));
  }
  async function reconcile() { await read(`${button('Reconcile file operation')}?.click()`); }
  await openRecovery(unresolved); await reconcile();
  await until("document.querySelector('[role=alert]')?.textContent.includes('match neither recorded version')", 'unresolved outcome warning');
  assert.equal(store.getPatchProposal(project.id, unresolved.id)?.state, 'applying');
  assert.equal(await readFile(unresolved.file, 'utf8'), divergent);
  await openRecovery(active); await reconcile();
  await until("document.querySelector('[role=alert]')?.textContent.includes('may still be running')", 'unsettled operation warning');
  assert.equal(store.getPatchProposal(project.id, active.id)?.state, 'applying');
  assert.equal(await readFile(active.file, 'utf8'), original);
  for (const fixture of fixtures.slice(0, 4)) {
    await openRecovery(fixture); await reconcile();
    await until("!document.querySelector('section[aria-label=\"File operation recovery\"]')", fixture.title + ' reconciled');
    assert.equal(store.getPatchProposal(project.id, fixture.id)?.state, fixture.expected);
    assert.equal(await readFile(fixture.file, 'utf8'), fixture.observed, 'Reconciliation must never modify the file.');
    const foreign = await fetch(`${base}/v1/projects/${other.id}/patch-proposals/${fixture.id}/reconcile`, { method: 'POST', headers });
    assert.equal(foreign.status, 404);
  }
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    reconciled: fixtures.slice(0, 4).map(f => f.expected), unresolvedWithheld: true, liveOperationWithheld: true, projectIsolation: true, filesUnchanged: true }));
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
