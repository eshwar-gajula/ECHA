import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { Store } from '../src/storage.js';

const executable = discoverBrowserExecutable(); assert.ok(executable);
const directory = await mkdtemp(join(tmpdir(), 'echa-artifact-search-')), token = randomBytes(32).toString('hex');
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  const web = join(directory, 'web');
  await new Promise<void>((ok, fail) => {
    const build = spawn(process.execPath, [resolve('web/node_modules/vite/bin/vite.js'), 'build', '--outDir', web], { cwd: resolve('web'), stdio: 'ignore' });
    build.once('error', fail); build.once('exit', code => code === 0 ? ok() : fail(new Error('WEB_BUILD_FAILED')));
  });
  store = new Store(join(directory, 'state.sqlite')); const project = store.createProject('Search smoke'), other = store.createProject('Other');
  const insert = store.db.prepare(`INSERT INTO project_artifacts(id,project_id,conversation_id,source_message_id,name,format,
    media_type,byte_length,sha256,content,idempotency_key,created_at,current_version,updated_at)
    VALUES(?,?,NULL,NULL,?,'markdown','text/markdown',?,?,?,?,?,1,?)`);
  let target = '';
  for (let i = 0; i < 105; i++) {
    const id = randomUUID(), bytes = Buffer.from(i === 0 ? 'Unique archival subject' : `General document ${i}`), time = new Date(1700000000000 + i).toISOString();
    if (!i) target = id;
    insert.run(id, project.id, `echa-response-${id.slice(0, 8)}.md`, bytes.length, createHash('sha256').update(bytes).digest('hex'), bytes, id, time, time);
  }
  app = createApi(store, token, undefined, web); const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  if (!server.address()) await new Promise<void>((ok, fail) => { server!.once('listening', ok); server!.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, base, undefined, request => typeof request.url === 'string' && new URL(request.url).origin === base && request.method === 'POST');
  const client = browser.client, session = page.sessionId, read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out: ${label}`);
  }
  const click = (selector: string) => read(`document.querySelector(${JSON.stringify(selector)}).click()`);
  await until('document.querySelector("#api-token")', 'unlock');
  await read('document.querySelector("#api-token").focus()'); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button'); await until('document.querySelector("#project-context-select")?.options.length >= 2', 'projects');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(project.id)}`, 'project');
  await click('#workspace-artifacts'); await until('document.querySelector(".artifact-library-search input")', 'search');
  await read('document.querySelector(".artifact-library-search input").focus()'); await client.send('Input.insertText', { text: 'Unique archival subject' }, session);
  await click('.artifact-library-search button[type=submit]');
  await until(`document.querySelector('.artifact-library-search')?.textContent.includes(${JSON.stringify(`echa-response-${target.slice(0, 8)}.md`)})`, 'result');
  await click('.artifact-library-search li button');
  await until('document.querySelector("#artifact-document-content")?.value === "Unique archival subject"', 'older artifact opened');
  assert.ok(other.id !== project.id);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, documents: 105, olderDocumentOpened: true }));
} finally {
  page?.close(); await browser?.close(); await app?.dispose();
  if (server) { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); }
  store?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
