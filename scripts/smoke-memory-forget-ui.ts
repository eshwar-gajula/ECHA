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
const directory = await mkdtemp(join(tmpdir(), 'echa-memory-forget-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Memory review fixture');
  const target = store.createMemory(project.id, 'Keep the release notes short', 'manual');
  const other = store.createProject('Other project');
  const privateMemory = store.createMemory(other.id, 'Private project note', 'manual');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  const deletePath = `/v1/projects/${project.id}/memories/${target.id}`;
  let deleteRequests = 0;
  page = await createPage(browser.client, origin + '/', undefined, request => {
    if (request.method !== 'DELETE' || request.url !== origin + deletePath) return false;
    deleteRequests++; return true;
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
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
  await click('#workspace-memory');
  await click(`#forget-memory-${target.id}`);
  await until("document.activeElement?.id==='forget-memory-title'", 'confirmation focus');
  assert.equal(deleteRequests, 0); assert.ok(store.getMemory(project.id, target.id));
  await click('.memory-card section button');
  await until(`document.activeElement?.id===${JSON.stringify('forget-memory-' + target.id)}`, 'return focus');
  assert.equal(deleteRequests, 0); assert.ok(store.getMemory(project.id, target.id));
  await click(`#forget-memory-${target.id}`);
  await until("document.querySelector('#forget-memory-title')", 'confirmation');
  await read("Array.from(document.querySelectorAll('.memory-card section button')).find(e=>e.textContent==='Confirm forgetting').click()");
  await until("document.querySelector('.memory-status')?.textContent==='Memory forgotten.'", 'deleted');
  await until("document.activeElement?.id==='memory-list-title'", 'list focus');
  assert.equal(deleteRequests, 1); assert.equal(store.getMemory(project.id, target.id), undefined);
  assert.ok(store.getMemory(other.id, privateMemory.id));
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realGatewaySQLite: true,
    confirmationFocus: true, cancelPreservesMemory: true, explicitDelete: true, projectIsolation: true }));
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
