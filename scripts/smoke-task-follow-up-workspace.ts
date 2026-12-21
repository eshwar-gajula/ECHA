import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

const executable = discoverBrowserExecutable(); assert.ok(executable);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-task-follow-up-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown, stage = 'fixture';
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Follow-up fixture');
  const task = store.createTask(project.id, 'Review deployment failure');
  store.transitionTask(project.id, task.id, task.revision, 'cancelled');
  const other = store.createProject('Other project');
  store.createTask(other.id, 'Private other task');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  let created = false;
  page = await createPage(browser.client, `${origin}/`, undefined, request => {
    if (!created && request.method === 'POST' && request.url === `${origin}/v1/projects/${project.id}/tasks/${task.id}/follow-ups`) { created = true; return true; }
    return false;
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return false;e.click();return true})()`), true);
  }
  async function activate(selector: string) {
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return false;e.focus();return document.activeElement===e})()`), true);
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }, session);
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, session);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()"); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(project.id)})`, 'project option');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('#workspace-tasks');
  stage = 'select original task';
  await until(`document.querySelector(${JSON.stringify('[data-task-id="' + task.id + '"]')})`, 'Original task');
  await click('[data-task-id="' + task.id + '"]');
  await until("document.querySelector('#developer-follow-up-instruction')", 'Eligibility-checked follow-up form');
  assert.equal(await read("document.body.textContent.includes('Private other task')"), false);
  await read("document.querySelector('#developer-follow-up-instruction').focus()");
  await client.send('Input.insertText', { text: 'Investigate deployment failure and propose a fix' }, session);
  stage = 'queue follow-up';
  await activate('form[aria-label="Task follow-up"] button[type=submit]');
  await until("document.activeElement?.id === 'selected-task-title' && document.activeElement?.textContent === 'Investigate deployment failure and propose a fix'", 'New task focused');
  const followUp = store.listTasks(project.id).find(item => item.objective === 'Investigate deployment failure and propose a fix');
  assert.equal(followUp?.state, 'queued');
  assert.equal(store.getTask(project.id, task.id)?.state, 'cancelled');
  assert.equal(store.taskFollowUpContext(project.id, followUp!.id)?.parentTaskId, task.id);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realApi: true,
    eligibility: true, queued: true, exactTaskFocus: true, projectIsolation: true, originalUnchanged: true }));
} catch (error) { failure = new Error(`Task follow-up smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error }); }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
