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
const directory = await mkdtemp(join(tmpdir(), 'echa-document-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Document workspace'), other = store.createProject('Foreign workspace');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve(process.env.ECHA_SMOKE_WEB_DIR ?? 'web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  let createApproved = false;
  const data = { title: 'Release notes', content: 'Initial document body.' };
  page = await createPage(browser.client, origin + '/', undefined, request => {
    if (request.method === 'POST' && !createApproved && typeof request.url === 'string' &&
        request.url === origin + `/v1/projects/${project.id}/artifacts/authored` && typeof request.postData === 'string') {
      try {
        const body = JSON.parse(request.postData) as { kind: string; data: unknown };
        if (body.kind === 'document' && JSON.stringify(body.data) === JSON.stringify(data)) { createApproved = true; return true; }
      } catch { /* Reject malformed requests. */ }
    }
    return request.method === 'PUT' && typeof request.url === 'string' &&
      new URL(request.url).origin === origin && new URL(request.url).pathname.startsWith(`/v1/projects/${project.id}/artifacts/`) &&
      typeof request.postData === 'string' && request.postData.includes('Revised document body.');
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 35_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    await until(`document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled`, selector);
    await read(`document.querySelector(${JSON.stringify(selector)}).click()`);
  }
  async function fill(selector: string, value: string) {
    await read(`(() => {const el=document.querySelector(${JSON.stringify(selector)});
      const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto,'value').set.call(el,${JSON.stringify(value)});
      el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()"); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(project.id)})`, 'project');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('#workspace-artifacts');
  await until("document.querySelector('[aria-label=\"Create project document\"]')", 'creation form');
  await read("document.querySelector('[aria-label=\"Create project document\"]').closest('details').open=true");
  const form = '[aria-label="Create project document"]';
  await fill(form + ' input', data.title); await fill(form + ' textarea', data.content);
  await click(form + ' button[type=submit]');
  await until(`document.querySelector(${JSON.stringify(form)})?.textContent.includes('Open created document')`, 'created document');
  await click(form + ' p button');
  await until("document.querySelector('#artifact-document-content')?.value.includes('Initial document body.')", 'editor');
  const artifacts = store.listProjectArtifacts(project.id)?.artifacts ?? [];
  assert.equal(artifacts.length, 1); const artifact = artifacts[0]!;
  await fill('#artifact-document-content', '# Release notes\n\nRevised document body.');
  await click('[data-artifact-action="save-revision"]');
  await until("document.querySelector('[data-artifact-action=export-xlsx]')?.getAttribute('data-artifact-version')==='2'", 'revision 2');
  assert.ok(createApproved);
  assert.match(store.getProjectArtifact(project.id, artifact.id)!.content, /Revised document body/u);
  assert.match(store.getProjectArtifactVersion(project.id, artifact.id, 1)!.content, /Initial document body/u);
  assert.equal((await app.request(`/v1/projects/${other.id}/artifacts/${artifact.id}`, { headers: { authorization: `Bearer ${token}` } })).status, 404);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    standaloneCreation: true, editor: true, revision: 2, history: true, foreignProjectDenied: true }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { await app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
