import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

// Isolated production UI and API, with a deterministic local model fixture.
const executable = discoverBrowserExecutable(); assert.ok(executable);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-follow-up-ui-'));
const previousRoot = process.env.ECHA_WORKSPACE_ROOT;
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  const first = join(directory, 'original'), other = join(directory, 'other');
  await mkdir(first); await mkdir(other); process.env.ECHA_WORKSPACE_ROOT = directory;
  const identity = (await captureWorkspaceDirectoryIdentity(first))!;
  store = new Store(join(directory, 'state.sqlite'));
  const project = store.createProject('Workspace follow-up smoke'), parent = store.createTask(project.id, 'Inspect original workspace');
  let inferenceCalls = 0;
  const registry = new ModelRegistry([{ id: 'fixture', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture-model', capabilities: ['chat', 'tools'] }] });
      if (String(input).endsWith('/chat/completions')) inferenceCalls++;
      return Response.json({ choices: [{ message: { tool_calls: [{ id: 'done', type: 'function', function: {
        name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'Fixture inspection completed.' }) } }] } }] });
    }) as typeof fetch);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'), new Harness(store, registry, directory));
  const running = store.transitionTask(project.id, parent.id, 0, 'running');
  store.setTaskWorkspaceIdentity(project.id, parent.id, identity);
  store.transitionTask(project.id, parent.id, running.revision, 'blocked', 'Fixture needs rework.');
  store.deleteTaskWorkspaceIdentity(project.id, parent.id);
  const child = store.createTaskFollowUp(project.id, parent.id, 'Continue inspection in original workspace', 'ui-fixture');
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  if (!server.address()) await new Promise<void>((ok, fail) => { server!.once('listening', ok); server!.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, base, undefined, request => {
    const url = new URL(request.url);
    return request.method === 'POST' && url.origin === base && !url.search &&
      url.pathname === `/v1/projects/${project.id}/tasks/run-next`;
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out: ${label}`);
  }
  const click = (selector: string) => read(`document.querySelector(${JSON.stringify(selector)})?.click()`);
  const button = (label: string) => `Array.from(document.querySelectorAll('button')).find(e => e.textContent.trim() === ${JSON.stringify(label)})`;
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options ?? []).some(e => e.value === ${JSON.stringify(project.id)})`, 'project');
  await read(`(() => { const e = document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(project.id)}); e.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  await until("document.querySelector('#workspace-tasks')", 'tasks navigation');
  await click('#workspace-tasks');
  await until(`document.querySelector('[data-task-id="${child.id}"]')`, 'follow-up task');
  await click(`[data-task-id="${child.id}"]`);
  await until("document.querySelector('#task-inherited-workspace-title')", 'workspace guidance');
  await read(`${button('Open workspace settings')}?.click()`);
  await until("document.querySelector('#workspace-root')", 'workspace settings');
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const run = (workspaceRoot: string) => fetch(`${base}/v1/projects/${project.id}/tasks/run-next`, {
    method: 'POST', headers, body: JSON.stringify({ taskId: child.id, privacy: 'local-only', workspaceRoot }) });
  const rejected = await run(other);
  assert.equal(rejected.status, 409); assert.deepEqual(await rejected.json(), { error: 'TASK_FOLLOW_UP_WORKSPACE_REQUIRED' });
  assert.equal(store.getTask(project.id, child.id)?.state, 'queued');
  assert.equal(inferenceCalls, 0, 'the rejected workspace must never reach the model');
  const accepted = await run(first); assert.equal(accepted.status, 200);
  assert.equal((await accepted.json() as { state: string }).state, 'verifying');
  assert.ok(inferenceCalls > 0, 'the accepted workspace reaches the deterministic model fixture');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, settingsLink: true,
    wrongWorkspaceRejected: true, originalWorkspaceAccepted: true, model: 'deterministic-local-fixture' }));
} finally {
  page?.close(); await browser?.close(); app?.dispose();
  if (server) { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server;
    await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); }
  store?.close();
  if (previousRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previousRoot;
  await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
