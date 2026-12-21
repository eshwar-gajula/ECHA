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

const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-effect-review-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Effect review fixture');
  const task = store.createTask(project.id, 'Review interrupted action');
  store.transitionTask(project.id, task.id, task.revision, 'cancelled');
  const effect = store.claimToolEffect(project.id, task.id, 'browser.submitForm', 'fixture-hash', 'fixture-key');
  assert.ok(store.claimToolEffectOutboxDispatch(effect.id, 'fixture-owner'));
  store.finishToolEffect(effect.id, 'uncertain', 'Synthetic interrupted action', 'fixture-owner');
  const otherTask = store.createTask(project.id, 'Inspect another task');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  const reviewPath = `/v1/projects/${project.id}/tasks/${task.id}/unresolved-effects/${effect.id}/review`;
  page = await createPage(browser.client, origin + '/', undefined, request => request.method === 'PUT' && request.url === origin + reviewPath);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    const detail = await read(`({ title:document.querySelector('#selected-task-title')?.textContent,
      effects:[...document.querySelectorAll('.task-effects')].map(e=>({open:e.open,text:e.textContent?.slice(0,1000)})) })`);
    throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(detail)}`);
  }
  async function click(selector: string) {
    await until(`document.querySelector(${JSON.stringify(selector)})`, selector);
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(e.disabled)return false;e.click();return true})()`), true);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(project.id)})`, 'project option');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('#workspace-tasks');
  await until("document.querySelector('.tasks-list-panel') && document.querySelector('#selected-task-title')", 'Tasks workspace');
  await click(`.tasks-list-panel [data-task-id="${task.id}"]`);
  await until("document.querySelector('#selected-task-title')?.textContent==='Review interrupted action'", 'selected task');
  await click('.task-effects summary');
  await until(`document.querySelector('form[aria-label="Review browser.submitForm, effect ${effect.id}"]')`, 'effect review');
  assert.equal(await read<boolean>("document.querySelector('.task-effects').textContent.includes('does not retry')"), true);
  await read(`(() => {const e=document.querySelector('.task-effects select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'not-observed');e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('.task-effects form button');
  await until("document.querySelector('.task-effects')?.textContent.includes('Finding recorded for this effect.')", 'recorded finding');
  const recorded = store.listUnresolvedTaskEffects(project.id, task.id).effects.find(item => item.id === effect.id);
  assert.equal(recorded?.disposition, 'not-observed'); assert.equal(recorded?.state, 'uncertain');
  assert.equal(store.taskFollowUpEligibility(project.id, task.id).eligible, false);
  await click(`.tasks-list-panel [data-task-id="${otherTask.id}"]`);
  await until("document.querySelector('#selected-task-title')?.textContent==='Inspect another task'", 'other task');
  assert.equal(await read<boolean>("document.querySelector('.task-effects')?.textContent.includes('Finding recorded for this effect.')"), false);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realGatewaySQLite: true,
    recordedFinding: true, uncertaintyPreserved: true, taskFeedbackIsolated: true }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
