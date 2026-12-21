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
const directory = await mkdtemp(join(tmpdir(), 'echa-worker-review-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined;
let server: ReturnType<typeof serve> | undefined, browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined, failure: unknown;
let stage = 'fixture';
try {
  store = new Store(join(directory, 'echa.db'));
  const project = store.createProject('Remote review smoke');
  const policy = store.getProjectPrivacyPolicy(project.id)!;
  store.setProjectPrivacyPolicy(project.id, policy.revision, 'cloud-assisted');
  const workers = new RemoteWorkers(store);
  const firstWorker = workers.register(project.id, 'Fixture one', 3600);
  const retryOriginal = workers.enqueue(project.id, 'Summarize the first synthetic report.', 'first');
  assert.equal(workers.claim(firstWorker.token)?.id, retryOriginal.id);
  workers.revoke(project.id, firstWorker.id);
  const secondWorker = workers.register(project.id, 'Fixture two', 3600);
  const cancelOriginal = workers.enqueue(project.id, 'Summarize the second synthetic report.', 'second');
  assert.equal(workers.claim(secondWorker.token)?.id, cancelOriginal.id);
  workers.revoke(project.id, secondWorker.id);
  const ownerCredential = randomBytes(32).toString('hex');
  app = createApi(store, ownerCredential, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  let loseEnqueue = true, loseCancel = true;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const pathname = new URL(request.url).pathname;
    const response = await api.fetch(request);
    // The real transaction has committed. Simulate an unconfirmed response
    // without changing the API, browser state, or the stored receipt.
    if (response.ok && request.method === 'POST' && pathname === `/v1/projects/${project.id}/remote-jobs` && loseEnqueue) {
      loseEnqueue = false;
      return new Response(null, { status: 503 });
    }
    if (response.ok && request.method === 'POST' && pathname.startsWith(`/v1/projects/${project.id}/remote-jobs/`) &&
        pathname.endsWith('/cancel') && loseCancel) {
      loseCancel = false;
      return new Response(null, { status: 503 });
    }
    return response;
  } });
  const localServer = server;
  if (!localServer.address()) await new Promise<void>((ok, fail) => { localServer.once('listening', ok); localServer.once('error', fail); });
  const address = localServer.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin, undefined, request =>
    ['Fetch', 'XHR'].includes(String(request.resourceType)) && (request.method === 'GET' ||
      (request.method === 'POST' && request.url.startsWith(`${origin}/v1/projects/${project.id}/remote-jobs/`) &&
        /\/(?:retry-reviewed|cancel-reviewed|cancel)$/u.test(request.url)) ||
      (request.method === 'POST' && request.url === `${origin}/v1/projects/${project.id}/remote-jobs`)));
  const client = browser.client, session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) { if (await read<boolean>(expression)) return; await delay(150); }
    const state = await read<string>(`JSON.stringify({view:document.querySelector('.app-shell')?.getAttribute('data-primary-view') ?? 'locked', alert:document.querySelector('[role=alert]')?.textContent ?? '', tokenLength:document.querySelector('#api-token')?.value.length ?? 0})`);
    throw new Error(`Timed out waiting for ${label}: ${state}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const x = document.querySelector(${JSON.stringify(selector)}); if (!x || x.disabled) return false; x.click(); return true; })()`), true);
  }
  const row = (id: string) => `[...document.querySelectorAll('#remote-workers-title ~ ul li')].find(x => [...x.childNodes].some(n => n.nodeType === 3 && n.textContent.includes(${JSON.stringify(id)})))`;
  async function rowButton(id: string, label: string) {
    assert.equal(await read<boolean>(`(() => { const row = ${row(id)}; const x = [...(row?.querySelectorAll('button') ?? [])].find(b => b.textContent.trim() === ${JSON.stringify(label)}); if (!x || x.disabled) return false; x.click(); return true; })()`), true);
  }
  async function selectState(state: string) {
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector('#remote-job-state'); if(!e)return false; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(state)});e.dispatchEvent(new Event('change',{bubbles:true}));return true})()`), true);
  }
  stage = 'unlock';
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: ownerCredential }, session);
  await click('.unlock-card button');
  await until("!!document.querySelector('#workspace-developer')", 'developer navigation');
  await click('#workspace-developer');
  stage = 'review';
  await until(`!!(${row(retryOriginal.id)}) && !!(${row(cancelOriginal.id)})`, 'uncertain jobs');
  await rowButton(retryOriginal.id, 'Retry reviewed job');
  await until("!!document.querySelector('[aria-label=\"Confirm recovery decision\"]')", 'retry confirmation');
  assert.equal(workers.reviewDecision(project.id, retryOriginal.id), undefined);
  await rowButton(retryOriginal.id, 'Confirm retry');
  await until("document.body.textContent.includes('Retry approved. New job:')", 'retry decision');
  const review = workers.reviewDecision(project.id, retryOriginal.id)!;
  assert.equal(review.decision, 'retry'); assert.ok(review.retryJobId); assert.notEqual(review.retryJobId, retryOriginal.id);
  stage = 'cancel';
  await selectState('review');
  await until(`!!(${row(cancelOriginal.id)})`, 'remaining review');
  await rowButton(cancelOriginal.id, 'Cancel reviewed job');
  assert.equal(workers.reviewDecision(project.id, cancelOriginal.id), undefined);
  await rowButton(cancelOriginal.id, 'Confirm cancel');
  await until(`(${row(cancelOriginal.id)})?.textContent.includes('Cancelled after review')`, 'cancel decision');
  assert.equal(workers.reviewDecision(project.id, cancelOriginal.id)?.decision, 'cancel');
  stage = 'refresh';
  await click('#remote-workers-title ~ button');
  await until(`!!(${row(retryOriginal.id)}) && !!(${row(cancelOriginal.id)})`, 'persisted review receipts');
  await selectState('queued');
  await until(`!!(${row(review.retryJobId)})`, 'persisted retry identity');
  await selectState('cancelled');
  await until(`!!(${row(retryOriginal.id)}) && !!(${row(cancelOriginal.id)})`, 'cancelled receipts');
  assert.ok(await read(`(${row(cancelOriginal.id)})?.textContent.includes('No retry was queued')`));
  stage = 'enqueue lost response';
  const input = 'Summarize the isolated lost response fixture.';
  await read("document.querySelector('#remote-job-input').focus()");
  await client.send('Input.insertText', { text: input }, session);
  const submit = "form:has(#remote-job-input) button";
  await click(submit);
  await until("document.body.textContent.includes('Queueing could not be confirmed')", 'unconfirmed enqueue');
  const matching = () => workers.jobs(project.id).filter(job => job.input === input);
  assert.equal(matching().length, 1);
  const queuedId = matching()[0]!.id;
  await click(submit);
  await until("document.body.textContent.includes('Text summary queued.')", 'enqueue retry');
  assert.equal(matching().length, 1, 'retry must reuse the committed job');
  assert.equal(matching()[0]!.id, queuedId);
  stage = 'cancel lost response';
  await until(`!!(${row(queuedId)})`, 'queued job');
  await rowButton(queuedId, 'Cancel');
  await until("document.body.textContent.includes('request could not be confirmed')", 'unconfirmed cancellation');
  assert.equal(matching()[0]!.state, 'cancelled');
  // A cancelled job no longer has a Cancel button after refresh. Repeat the
  // same authenticated request to verify the durable cancellation receipt.
  const repeated = await api.request(`/v1/projects/${project.id}/remote-jobs/${queuedId}/cancel`, {
    method: 'POST', headers: { authorization: `Bearer ${ownerCredential}` }
  });
  assert.equal(repeated.status, 200);
  assert.equal((await repeated.json() as { state: string }).state, 'cancelled');
  stage = 'older review pagination';
  const oldest = workers.enqueue(project.id, 'Review the oldest synthetic job.', 'pagination-oldest');
  const markReview = store.db.prepare("UPDATE remote_jobs SET state='review' WHERE project_id=? AND id=?");
  markReview.run(project.id, oldest.id);
  store.db.prepare('UPDATE remote_jobs SET created_at=? WHERE project_id=? AND id=?').run('2000-01-01T00:00:00.000Z', project.id, oldest.id);
  for (let index = 0; index < 55; index++) {
    const job = workers.enqueue(project.id, `Synthetic pagination job ${index}.`, `pagination-${index}`);
    markReview.run(project.id, job.id);
  }
  await selectState('review');
  // Refresh resets keyset pages after the fixture inserts new rows.
  await until("!!document.querySelector('#remote-workers-title ~ button:not(:disabled)')", 'refresh available');
  await click('#remote-workers-title ~ button');
  await until("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Load older jobs')", 'older page control');
  assert.equal(await read(`Boolean(${row(oldest.id)})`), false);
  await read("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Load older jobs').click()");
  await until(`!!(${row(oldest.id)})`, 'older review job');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realApi: true,
    revokedLeases: true, explicitReview: true, retryIdentityPersisted: true, cancelPersisted: true,
    lostEnqueueResponseReusedJob: true, lostCancellationReceiptReplayed: true, olderReviewReachable: true, externalNetwork: false }));
} catch (error) { failure = new Error(`Remote worker review smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error }); }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) { if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`); else failure = new AggregateError(errors, 'Isolated cleanup failed'); }
}
if (failure) throw failure;
