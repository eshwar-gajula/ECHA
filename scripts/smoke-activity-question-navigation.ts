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
const directory = await mkdtemp(join(tmpdir(), 'echa-activity-navigation-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown, stage = 'fixture';
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Activity navigation fixture');
  const task = store.createTask(project.id, 'Choose release workspace');
  const lease = store.claimTaskRunLease(project.id, task.id); assert.ok(lease);
  const { question } = store.createTaskQuestion(project.id, task.id, lease.task.revision, 'Which workspace should I use?', lease.leaseId);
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
  let answerAllowed = false;
  page = await createPage(browser.client, `${origin}/`, undefined, request => {
    if (!answerAllowed && request.method === 'POST' && request.url === `${origin}/v1/projects/${project.id}/tasks/${task.id}/questions/${question.id}/answer`) {
      answerAllowed = true; return true;
    }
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
  await click('#workspace-home');
  await click('#workspace-activity');
  stage = 'current task activity';
  const questionAction = '[aria-label="Answer question: Choose release workspace"]';
  await until(`document.querySelector(${JSON.stringify(questionAction)})`, 'Open question action');
  assert.equal(await read("document.querySelector('[aria-labelledby=activity-decisions-title]')?.textContent.includes('Which workspace should I use?')"), true);
  await activate(questionAction);
  await until(`document.activeElement?.id === ${JSON.stringify('inbox-question-answer-' + question.id)}`, 'Exact answer focus');
  assert.equal(await read("document.querySelector('#workspace-inbox')?.getAttribute('aria-current')"), 'page');
  await client.send('Input.insertText', { text: 'Use the release workspace.' }, session);
  await read(`document.querySelector('form[aria-label="Answer: Choose release workspace"] button[type=submit]').click()`);
  await until("document.querySelector('.activity-question-answer')?.textContent.includes('Use the release workspace.')", 'Saved answer');
  assert.equal(store.getAgentQuestion(project.id, question.id)?.state, 'answered');
  assert.equal(store.getTask(project.id, task.id)?.state, 'queued');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realApi: true,
    questionNavigation: true, exactAnswerFocus: true, answerPersisted: true, taskQueued: true }));
} catch (error) { failure = new Error(`Activity navigation smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error }); }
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
