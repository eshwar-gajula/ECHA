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
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';

const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-remote-forget-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown, stage = 'fixture';
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Remote forgetting smoke');
  const policy = store.getProjectPrivacyPolicy(project.id)!;
  store.setProjectPrivacyPolicy(project.id, policy.revision, 'cloud-assisted');
  const workers = new RemoteWorkers(store), worker = workers.register(project.id, 'Fixture', 3600);
  const job = workers.enqueue(project.id, 'Synthetic private input.', 'forget-fixture');
  const claim = workers.claim(worker.token); assert.ok(claim); assert.equal(claim.id, job.id);
  workers.complete(worker.token, job.id, claim.lease, 'Synthetic private summary.');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve(process.env.ECHA_FORGET_WEB_DIR ?? 'web/dist'));
  const api = app;
  const forgetStatuses: number[] = [];
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const response = await api.fetch(request);
    if (new URL(request.url).pathname.endsWith('/forget')) forgetStatuses.push(response.status);
    return response;
  } });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin, undefined, request => {
    if (request.method !== 'POST' || request.url !== `${origin}/v1/projects/${project.id}/remote-jobs/${job.id}/forget` ||
        request.contentType !== 'application/json' || typeof request.postData !== 'string') return false;
    try { return JSON.stringify(JSON.parse(request.postData)) === JSON.stringify({ confirmId: job.id }); }
    catch { return false; }
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) { if (await read<boolean>(expression)) return; await delay(100); }
    const status = await read<string>(`JSON.stringify({alerts:[...document.querySelectorAll('[role=alert],[role=status]')].map(x=>x.textContent).slice(0,8),row:(${row})?.textContent})`);
    throw new Error(`Timed out waiting for ${label}: ${status}; forget HTTP statuses ${forgetStatuses.join(',')}`);
  }
  async function click(selector: string) {
    await until(`Boolean(document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled)`, selector);
    await read(`document.querySelector(${JSON.stringify(selector)}).click()`);
  }
  const row = `[...document.querySelectorAll('#remote-workers-title ~ ul li')].find(x => [...x.childNodes].some(n => n.nodeType === 3 && n.textContent.includes(${JSON.stringify(job.id)})))`;
  const button = (label: string) => `([...(((${row})?.querySelectorAll('button')) ?? [])].find(b=>b.textContent.trim()===${JSON.stringify(label)}))`;
  async function rowButton(label: string) {
    await until(`Boolean(${button(label)} && !${button(label)}.disabled)`, label);
    await read(`${button(label)}.click()`);
  }
  stage = 'unlock';
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await click('#workspace-developer');
  stage = 'completed';
  await until("!!document.querySelector('#remote-job-state')", 'job filter');
  await read(`(() => { const x=document.querySelector('#remote-job-state'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(x,'completed'); x.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await until(`!!(${row})`, 'completed job');
  assert.match(await read<string>(`(${row}).textContent`), /Synthetic private summary/u);
  stage = 'confirmation';
  await rowButton('Forget job text');
  await until("!!document.querySelector('[aria-label=\"Confirm forgetting remote job\"]')", 'confirmation');
  await rowButton('Back');
  assert.equal(workers.jobs(project.id).find(item => item.id === job.id)?.result, 'Synthetic private summary.');
  await rowButton('Forget job text'); await rowButton('Confirm forget');
  await until(`(${row})?.textContent.includes('Job text forgotten.')`, 'forgotten status');
  const saved = workers.jobs(project.id).find(item => item.id === job.id)!;
  assert.equal(saved.forgotten, true); assert.equal(saved.result, null);
  assert.equal(await read<boolean>(`(${row}).textContent.includes('Synthetic private summary.')`), false);
  assert.throws(() => workers.enqueue(project.id, 'Synthetic private input.', 'forget-fixture'), /REMOTE_JOB_CONFLICT/u);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realApi: true, confirmation: true, textForgotten: true, replayFenced: true }));
} catch (error) { failure = new Error(`Remote forgetting UI smoke failed at ${stage}`, { cause: error }); }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { await app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { server.closeAllConnections?.(); const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) { if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`); else failure = new AggregateError(errors, 'Isolated cleanup failed'); }
}
if (failure) throw failure;
