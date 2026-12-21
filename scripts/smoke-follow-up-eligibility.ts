import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

// Seed an isolated workspace and review record, then exercise the real UI and API.
const executable = discoverBrowserExecutable(); assert.ok(executable);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-follow-up-ui-'));
const workspace = join(directory, 'workspace'); await mkdir(workspace);
await writeFile(join(workspace, 'file.ts'), 'old');
const identity = await captureWorkspaceDirectoryIdentity(workspace); assert.ok(identity);
const store = new Store(join(directory, 'echa.db'));
const project = store.createProject('Follow-up fixture');
const task = store.createTask(project.id, 'Review fixture change');
const running = store.transitionTask(project.id, task.id, task.revision, 'running');
store.setTaskWorkspaceIdentity(project.id, task.id, identity);
const proposal = store.createPatchProposal(project.id, task.id, 'file.ts', 'old', 'new', new Date(Date.now() + 600_000).toISOString());
store.transitionTask(project.id, task.id, running.revision, 'verifying', 'Original workspace evidence');
const token = randomBytes(32).toString('hex');
const app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
const server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
  const response = await app.fetch(request);
  if (request.method === 'POST' && response.status >= 400) console.error('Fixture POST failed:', new URL(request.url).pathname, response.status);
  return response;
} });
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  if (!server.address()) await new Promise<void>((ok, fail) => { server.once('listening', ok); server.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const base = `http://127.0.0.1:${address.port}`;
  // CDP blocks mutations by default. Allow only the two fixture-scoped actions.
  page = await createPage(browser.client, `${base}/`, undefined, request => {
    if (request.method !== 'POST' || typeof request.url !== 'string') return false;
    const url = new URL(request.url);
    return url.origin === base && !url.search && (
      url.pathname === `/v1/projects/${project.id}/patch-proposals/${proposal.id}/reject` ||
      url.pathname === `/v1/projects/${project.id}/tasks/${task.id}/follow-ups`);
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error('Timed out: ' + label);
  }
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until("document.querySelector('#project-context-select')", 'project selector');
  await read(`(() => { const e = document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(project.id)}); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(project.id)}`, 'project selection');
  await read("document.querySelector('#workspace-developer').click()");
  await until(`document.querySelector('[data-task-id="${task.id}"]')`, 'task list');
  await read(`document.querySelector('[data-task-id="${task.id}"]').click()`);
  await until(`document.querySelector('[aria-label="Follow-up eligibility"]')?.textContent.includes('outstanding file proposals')`, 'blocked follow-up');
  assert.equal(await read(`!!document.querySelector('form[aria-label="Engineering follow-up"]')`), false);
  await read("document.querySelector('#workspace-tasks').click()");
  await until(`document.querySelector('#selected-task-title')?.textContent === 'Review fixture change'`, 'selected task in Tasks');
  await until(`document.querySelector('[aria-label="Outstanding file proposals"] button')`, 'proposal list');
  await read(`document.querySelector('[aria-label="Outstanding file proposals"] button').click()`);
  await until(`document.querySelector('[aria-label="Patch proposal review"] button')`, 'proposal review');
  await read(`[...document.querySelectorAll('[aria-label="Patch proposal review"] button')].find(e => e.textContent.trim() === 'Reject proposal').click()`);
  for (let i = 0; i < 30 && store.getPatchProposal(project.id, proposal.id)?.state !== 'rejected'; i++) await delay(100);
  if (store.getPatchProposal(project.id, proposal.id)?.state !== 'rejected') {
    throw new Error('Rejection did not persist. Visible messages: ' + await read<string>(`[...document.querySelectorAll('[role="alert"], [role="status"]')].map(e => e.textContent).filter(Boolean).slice(0, 20).join(' | ')`));
  }
  assert.equal(store.getPatchProposal(project.id, proposal.id)?.state, 'rejected');
  assert.equal(await readFile(join(workspace, 'file.ts'), 'utf8'), 'old');
  await read("document.querySelector('#workspace-developer').click()");
  await until(`document.querySelector('form[aria-label="Engineering follow-up"] textarea')`, 'eligible follow-up');
  await read("document.querySelector('#developer-follow-up-instruction').focus()");
  await client.send('Input.insertText', { text: 'Reconsider the rejected change' }, session);
  await until(`document.querySelector('form[aria-label="Engineering follow-up"] button[type=submit]') && !document.querySelector('form[aria-label="Engineering follow-up"] button[type=submit]').disabled`, 'submit enabled');
  await read(`document.querySelector('form[aria-label="Engineering follow-up"] button[type=submit]').click()`);
  await until("document.querySelector('#developer-detail-title')?.textContent === 'Reconsider the rejected change'", 'queued child selected');
  const child = store.listTasks(project.id).find(item => item.objective === 'Reconsider the rejected change');
  assert.ok(child); assert.equal(child.state, 'queued');
  assert.equal(store.getTask(project.id, task.id)?.state, 'blocked');
  assert.match(store.getTask(project.id, task.id)?.evidence ?? '', /Superseded by follow-up/u);
  assert.equal(store.taskFollowUpContext(project.id, child.id)?.parentTaskId, task.id);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, blockedBeforeReject: true,
    rejectedWithoutFileChanges: true, eligibleAfterReject: true, queuedChild: true, originalSuperseded: true, inferenceTested: false }));
} finally {
  page?.close(); await browser?.close(); await app.dispose();
  if ('closeAllConnections' in server) server.closeAllConnections();
  await new Promise<void>((ok, fail) => server.close(error => error ? fail(error) : ok()));
  store.close(); await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
