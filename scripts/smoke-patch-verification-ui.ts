import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { access, mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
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
const addon = loadNativeWorkspaceAddon(); assert.ok(addon);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-patch-verify-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  const original = 'export const value: number = 1;\n', updated = 'export const value: number = "wrong";\n';
  await writeFile(join(directory, 'model.ts'), original);
  const identity = await captureWorkspaceDirectoryIdentity(directory); assert.ok(identity);
  store = new Store(':memory:');
  const registry = new ModelRegistry([]), token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve(process.env.ECHA_SMOKE_WEB_DIST ?? 'web/dist'), new Harness(store, registry, directory, undefined, undefined, addon));
  const project = store.createProject('Proposal verification UI'), task = store.createTask(project.id, 'Review the change');
  const lease = store.claimTaskRunLease(project.id, task.id); assert.ok(lease);
  store.setTaskWorkspaceIdentity(project.id, task.id, identity);
  const proposal = store.createPatchProposal(project.id, task.id, 'model.ts', original, updated, new Date(Date.now() + 300_000).toISOString());
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  if (!server.address()) await new Promise<void>((ok, fail) => { server!.once('listening', ok); server!.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(edge);
  const verifyUrl = `${base}/v1/projects/${project.id}/patch-proposals/${proposal.id}/verify`;
  page = await createPage(browser.client, base, undefined, request => request.method === 'POST' && request.url === verifyUrl);
  const read = <T>(expression: string) => evaluate<T>(browser!.client, page!.sessionId, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 250; i++) { if (await read<boolean>(expression)) return; await delay(100); }
    const check = label === 'compiler result' ? await fetch(`${base}/v1/projects/${project.id}/patch-proposals/${proposal.id}/verify`, { method: 'POST', headers: { authorization: `Bearer ${token}` } }) : undefined;
    throw new Error(`Timed out: ${label}; verification=${await read('document.querySelector(\'[aria-label="Proposal verification"]\')?.textContent')}; api=${check ? `${check.status} ${await check.text()}` : ''}`);
  }
  const click = (selector: string) => read(`document.querySelector(${JSON.stringify(selector)})?.click()`);
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await browser.client.send('Input.insertText', { text: token }, page.sessionId); await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options ?? []).some(o => o.value === ${JSON.stringify(project.id)})`, 'project options');
  await read(`(() => { const e = document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(project.id)}); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await click('#workspace-tasks');
  const taskSelector = `.tasks-list-item[data-task-id="${task.id}"]`;
  await until(`!!document.querySelector(${JSON.stringify(taskSelector)})`, 'task'); await click(taskSelector);
  const review = `button[aria-label=${JSON.stringify(`Review model.ts, pending, proposal ${proposal.id.slice(0, 8)}`)}]`;
  await until(`!!document.querySelector(${JSON.stringify(review)})`, 'proposal'); await click(review);
  await until(`!!document.querySelector('[aria-label="Proposed line differences"]')`, 'line comparison');
  assert.ok(await read<boolean>(`(() => { const diff=document.querySelector('[aria-label="Proposed line differences"]');
    return diff?.textContent.includes('Removed 1') && diff?.textContent.includes('Added 1') &&
      !!document.querySelector('details summary'); })()`));
  const verify = '[aria-label="Proposal verification"] button';
  await until(`!!document.querySelector(${JSON.stringify(verify)})`, 'verification control');
  await click(verify);
  await until(`document.querySelector('[aria-label="Proposal verification"] [role="status"]')?.textContent.includes('1 new errors')`, 'compiler result');
  assert.ok(await read<boolean>("document.querySelector('[aria-label=\"New compiler errors\"]')?.textContent.includes('TS2322')"));
  assert.equal(store.getPatchProposal(project.id, proposal.id)?.state, 'pending');
  assert.equal(await readFile(join(directory, 'model.ts'), 'utf8'), original);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, accessibleLineDiff: true, compilerDiagnostic: 'TS2322', pendingUnchanged: true }));
} finally {
  page?.close(); await browser?.close(); await app?.dispose();
  if (server) { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); }
  store?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
