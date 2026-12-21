import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createCanvas } from '@napi-rs/canvas';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { ProjectImageAssets } from '../src/project-image-assets.js';
import { Store } from '../src/storage.js';

const executable = discoverBrowserExecutable(); assert.ok(executable);
const directory = await mkdtemp(join(tmpdir(), 'echa-project-image-compare-')), token = randomBytes(32).toString('hex');
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  const web = join(directory, 'web');
  await new Promise<void>((ok, fail) => {
    const build = spawn(process.execPath, [resolve('web/node_modules/vite/bin/vite.js'), 'build', '--outDir', web], { cwd: resolve('web'), stdio: 'ignore' });
    build.once('error', fail); build.once('exit', code => code === 0 ? ok() : fail(new Error('WEB_BUILD_FAILED')));
  });
  store = new Store(join(directory, 'state.sqlite'));
  const project = store.createProject('Comparison'), other = store.createProject('Other');
  const assets = new ProjectImageAssets(store.db), canvas = createCanvas(32, 32), context = canvas.getContext('2d');
  const save = async (projectId: string, title: string, color: string) => {
    context.fillStyle = color; context.fillRect(0, 0, 32, 32);
    return (await assets.save(projectId, title, canvas.toBuffer('image/png'), title.replaceAll(' ', '-'), new AbortController().signal)).asset;
  };
  const first = await save(project.id, 'Black square', '#000'), second = await save(project.id, 'Red square', '#f00');
  await save(other.id, 'Private square', '#fff');
  app = createApi(store, token, undefined, web); const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  if (!server.address()) await new Promise<void>((ok, fail) => { server!.once('listening', ok); server!.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, base, undefined, request => typeof request.url === 'string' &&
    new URL(request.url).origin === base && new URL(request.url).pathname.startsWith('/v1/') && ['POST', 'PUT', 'DELETE'].includes(String(request.method)));
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    const state = await read(`(() => {const e=document.querySelector('#project-image-compare-title')?.parentElement; return {text:e?.textContent, selects:[...(e?.querySelectorAll('select')??[])].map(x=>x.value), checks:[...(e?.querySelectorAll('input[type=checkbox]')??[])].map(x=>({checked:x.checked,disabled:x.disabled})), buttons:[...(e?.querySelectorAll('button')??[])].map(x=>({text:x.textContent,disabled:x.disabled}))}})()`);
    throw new Error(`Timed out: ${label} ${JSON.stringify(state)}`);
  }
  const click = (selector: string) => read(`document.querySelector(${JSON.stringify(selector)}).click()`);
  await until('document.querySelector("#api-token")', 'unlock');
  await read('document.querySelector("#api-token").focus()'); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button'); await until('document.querySelector("#project-context-select")?.options.length >= 2', 'projects');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(project.id)}`, 'project');
  await click('#workspace-artifacts'); await until('document.querySelector(".project-image-compare, .project-image-library section") || document.querySelector("#project-image-compare-title")', 'library');
  await read("Array.from(document.querySelectorAll('details')).find(e=>e.querySelector('summary')?.textContent==='Saved project images').open=true");
  await until('document.querySelector("#project-image-compare-title")', 'comparison');
  for (const [index, id] of [first.id, second.id].entries()) {
    await read(`(() => {const e=document.querySelectorAll('#project-image-compare-title + fieldset select')[${index}];Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(id)});e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`document.querySelectorAll('#project-image-compare-title + fieldset select')[${index}]?.value === ${JSON.stringify(id)}`, 'selection');
  }
  await click('#project-image-compare-title + fieldset label:nth-of-type(3) input');
  await click('#project-image-compare-title + fieldset label:last-of-type input');
  await until("!Array.from(document.querySelectorAll('button')).find(e=>e.textContent.trim()==='Compare saved images')?.disabled", 'consent');
  await read("Array.from(document.querySelectorAll('button')).find(e=>e.textContent.trim()==='Compare saved images').click()");
  await until("document.querySelector('.local-image-comparison-result')?.textContent.includes('100.00%')", 'comparison metrics');
  await until("document.querySelector('.image-comparison-review img')?.naturalWidth === 32", 'difference preview');
  assert.equal(await read("document.body.textContent.includes('Private square')"), false);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, scopedSelection: true, localComparison: true, differencePreview: true }));
} finally {
  page?.close(); await browser?.close(); await app?.dispose();
  if (server) { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server;
    await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); }
  store?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
