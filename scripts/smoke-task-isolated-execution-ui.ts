import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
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
import { isolatedContainerAvailable } from '../src/workspace-isolated-tests.js';

// Real native workspace and pinned Docker runner. The model is a deterministic
// tool-call fixture, so this smoke makes no claim about production inference.
const executable = discoverBrowserExecutable(), addon = loadNativeWorkspaceAddon();
assert.ok(executable); assert.ok(addon);
assert.ok(await isolatedContainerAvailable(AbortSignal.timeout(8000)), 'The pinned local Docker image and engine are required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-isolated-execution-'));
const previousRoot = process.env.ECHA_WORKSPACE_ROOT;
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  process.env.ECHA_WORKSPACE_ROOT = directory;
  await writeFile(join(directory, 'answer.test.js'), 'import test from "node:test"; import assert from "node:assert/strict"; test("answer", () => assert.equal(6 * 7, 42));\n');
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Isolated execution fixture');
  const task = store.createTask(project.id, 'Run the saved test suite');
  let toolRequests = 0;
  const registry = new ModelRegistry([{ id: 'fixture-local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }], (async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (request.url.endsWith('/models')) return Response.json({ data: [{ id: 'fixture-model', capabilities: ['chat', 'tools'] }] });
    const payload = await request.json() as { tools: Array<{ function: { name: string } }>; messages: Array<{ role: string; content: string }> };
    assert.ok(payload.tools.some(tool => tool.function.name === 'workspace_testSources'));
    toolRequests++;
    const inspected = payload.messages.some(message => message.role === 'tool' && message.content.includes('"complete":true'));
    const call = inspected ? { name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'The isolated test suite passed.' }) }
      : { name: 'workspace_testSources', arguments: '{}' };
    return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: call }] } }] });
  }) as typeof fetch);
  const token = randomBytes(32).toString('hex');
  const harness = new Harness(store, registry, directory, undefined, undefined, addon);
  app = createApi(store, token, registry, resolve(process.env.ECHA_SMOKE_WEB_DIR ?? 'web/dist'), harness);
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const runPath = `/v1/projects/${project.id}/tasks/run-next`;
  let submitted: Record<string, unknown> | undefined;
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`, undefined, request => {
    if (request.method !== 'POST' || new URL(String(request.url)).pathname !== runPath) return false;
    if (typeof request.postData === 'string') submitted = JSON.parse(request.postData) as Record<string, unknown>;
    return true;
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string, timeout = 35_000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    await until(`document.querySelector(${JSON.stringify(selector)})`, selector);
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(e.disabled)return false;e.focus();e.click();return true})()`), true);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()"); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(project.id)})`, 'project');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('#workspace-settings');
  await until("document.querySelector('#workspace-root')", 'workspace setting');
  await read("document.querySelector('#workspace-root').focus()"); await client.send('Input.insertText', { text: directory }, session);
  await click('#workspace-tasks'); await click(`[data-task-id="${task.id}"]`);
  const section = '[aria-labelledby="task-isolated-tests-title"]';
  await click(`${section} input[type=checkbox]`);
  await click(`${section} button`);
  await until(`!document.querySelector(${JSON.stringify(section)})`, 'task execution started', 35_000);
  const deadline = Date.now() + 90_000;
  while (store.getTask(project.id, task.id)?.state === 'running' && Date.now() < deadline) await delay(200);
  assert.equal(submitted?.isolatedTestsAuthorized, true); assert.equal(submitted?.privacy, 'local-only');
  assert.equal(submitted?.taskId, task.id); assert.equal(submitted?.workspaceRoot, directory);
  assert.equal(store.getTask(project.id, task.id)?.state, 'verifying');
  const evidence = store.workspaceEvidence(project.id, task.id);
  assert.ok(evidence.some(item => item.kind === 'test' && item.success && item.complete));
  assert.ok(toolRequests >= 2);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realDocker: true,
    realNativeWorkspace: true, deterministicModelFixture: true, toolRequests, durableTestEvidence: true, productionInferenceVerified: false }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { await app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  if (previousRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previousRoot;
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
