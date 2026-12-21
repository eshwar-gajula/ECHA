import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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
const directory = await mkdtemp(join(tmpdir(), 'echa-freshness-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  const path = join(directory, 'answer.ts'), original = 'export const answer = 42;\n';
  await writeFile(path, original);
  const identity = await captureWorkspaceDirectoryIdentity(directory); assert.ok(identity);
  store = new Store(':memory:');
  const project = store.createProject('Freshness fixture'), task = store.createTask(project.id, 'Inspect answer');
  assert.ok(store.claimTaskRunLease(project.id, task.id)); store.setTaskWorkspaceIdentity(project.id, task.id, identity);
  const claims = [{ kind: 'workspace.readText' as const, path: 'answer.ts', sha256: createHash('sha256').update(original).digest('hex') }];
  store.setTaskWorkspaceCompletionEvidence(project.id, task.id, 'Inspected', claims);
  store.transitionTask(project.id, task.id, store.getTask(project.id, task.id)!.revision, 'verifying');
  const registry = new ModelRegistry([]), harness = new Harness(store, registry, directory, undefined, undefined, addon);
  const completed = await harness.verify(project.id, task.id, 'Independent review', claims); assert.equal(completed.state, 'completed');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'), harness);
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
  const button = (label: string) => `Array.from(document.querySelectorAll('button')).find(e=>e.textContent.trim()===${JSON.stringify(label)})`;
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()"); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(project.id)})`, 'project');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('#workspace-tasks'); await click(`[data-task-id="${task.id}"]`);
  await until(button('Load receipt'), 'receipt'); await read(`${button('Load receipt')}.click()`);
  await until(button('Compare current inputs'), 'comparison'); await read(`${button('Compare current inputs')}.click()`);
  const panel = `document.querySelector('[aria-label="Current workspace input comparison"]')`;
  await until(`${panel}?.textContent.includes('Matches the recorded input fingerprint')`, 'matching inputs');
  await writeFile(path, 'export const answer = 0;\n');
  await read(`${button('Compare current inputs')}.click()`);
  await until(`${panel}?.textContent.includes('Differs from the recorded input fingerprint')`, 'changed inputs');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realNativeSnapshots: true, historicalReceipt: true, changeDetected: true }));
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
