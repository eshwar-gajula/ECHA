import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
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
import { isolatedContainerAvailable } from '../src/workspace-isolated-tests.js';

const executable = discoverBrowserExecutable(), addon = loadNativeWorkspaceAddon();
assert.ok(executable, 'A supported local browser is required.');
assert.ok(addon, 'The native workspace addon is required.');
assert.ok(await isolatedContainerAvailable(AbortSignal.timeout(8_000)), 'The pinned local Docker test image is required.');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-rebase-test-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let registry: ModelRegistry | undefined, failure: unknown;
try {
  const workspace = join(directory, 'workspace'); await mkdir(workspace);
  const source = join(workspace, 'answer.ts');
  const base = 'export const first = 1;\nexport const second = 2;\nexport const third = 3;\n';
  const draft = base.replace('first = 1', 'first = 10');
  const saved = base.replace('third = 3', 'third = 30');
  await writeFile(source, base);
  await writeFile(join(workspace, 'answer.test.js'), 'import test from "node:test"; import assert from "node:assert/strict"; test("answer", () => assert.equal(2 + 2, 4));\n');
  const identity = await captureWorkspaceDirectoryIdentity(workspace); assert.ok(identity);
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Rebase and saved test'), task = store.createTask(project.id, 'Inspect and verify');
  const lease = store.claimTaskRunLease(project.id, task.id, { workspaceIdentity: identity }); assert.ok(lease);
  store.setTaskWorkspaceIdentity(project.id, task.id, identity);
  registry = new ModelRegistry([]);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve(process.env.ECHA_SMOKE_WEB_DIR ?? 'web/dist'),
    new Harness(store, registry, workspace, undefined, undefined, addon));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const testPath = `/v1/projects/${project.id}/tasks/${task.id}/workspace/test`;
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`, undefined, request =>
    request.method === 'POST' && new URL(String(request.url)).pathname === testPath);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    const detail = await read<string>(`Array.from(document.querySelectorAll('[role=alert], [role=status]')).map(e=>e.textContent).join(' | ').slice(0,1200)`);
    throw new Error(`Timed out waiting for ${label}: ${detail}`);
  }
  const button = (label: string) => `Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(label)})`;
  async function click(expression: string, label: string) {
    await until(expression, label);
    assert.equal(await read<boolean>(`(() => {const e=(${expression});if(e.disabled)return false;e.focus();e.click();return true})()`), true);
  }
  const selector = (value: string) => `document.querySelector(${JSON.stringify(value)})`;
  await until(selector('#api-token'), 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click(selector('.unlock-card button'), 'unlock button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(project.id)})`, 'project');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click(selector('#workspace-developer'), 'developer workspace');
  await click(selector(`[data-task-id="${task.id}"]`), 'task');
  await click(selector('[aria-label="Open file answer.ts"]'), 'source');
  await until(selector('.monaco-editor .inputarea'), 'Monaco editor');
  await read("document.querySelector('.monaco-editor .inputarea').focus()");
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 2 }, session);
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 2 }, session);
  await client.send('Input.insertText', { text: draft }, session);
  await until(button('Discard draft'), 'local draft');
  await writeFile(source, saved);
  // Navigating away and back reloads the saved version while retaining the draft.
  await click(selector('[aria-label="Open file answer.test.js"]'), 'test file');
  await until(selector('[aria-label="Run saved test file"]'), 'saved test action');
  await click(selector('[aria-label="Open file answer.ts"]'), 'reopen source');
  await until(selector('[aria-label="Rebase file draft"]'), 'stale draft warning');
  assert.equal(await read<boolean>(`(${button('Submit reviewed change')}).disabled`), true);
  await click(button('Preview non-overlapping rebase'), 'rebase preview');
  await until("document.body.textContent.includes('Review the combined draft before accepting.')", 'preview');
  await click(button('Accept rebased draft'), 'accept rebase');
  await until(`!${selector('[aria-label="Rebase file draft"]')} && !(${button('Submit reviewed change')}).disabled`, 'rebased draft ready');
  assert.equal(await readFile(source, 'utf8'), saved, 'Rebasing must not write the saved file.');
  await click(selector('[aria-label="Open file answer.test.js"]'), 'reopen test');
  await until(`${selector('[aria-label="Run saved test file"]')} && !(${button('Run this saved test')}).disabled`, 'container ready');
  await click(button('Run this saved test'), 'run saved test');
  await until("document.querySelector('[aria-label=\"Isolated Node tests\"]')?.textContent.includes('Tests passed')", 'real isolated test result');
  assert.equal(await read("document.activeElement?.getAttribute('aria-label')"), 'Isolated Node tests');
  assert.equal(await read("document.querySelector('[aria-label=\"Executed test paths\"] li')?.textContent"), 'answer.test.js');
  const evidence = store.workspaceEvidence(project.id, task.id);
  assert.ok(evidence.some(entry => entry.kind === 'test' && entry.success && !entry.complete), 'Selected test evidence is not full coverage.');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realEditor: true,
    staleDraft: true, explicitRebase: true, savedFileUnchanged: true, realDockerTest: true, selectedEvidence: true, resultsFocused: true }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { await app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { registry?.dispose(); store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
