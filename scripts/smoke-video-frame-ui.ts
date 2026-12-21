import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
const ffmpeg = resolve('.data/ffmpeg-verification/node_modules/ffmpeg-static/ffmpeg.exe');
await access(ffmpeg);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-video-ui-'));
const previous = process.env.ECHA_FFMPEG_PATH;
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  const source = join(directory, 'synthetic.mp4');
  await promisify(execFile)(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'lavfi', '-i',
    'color=c=green:s=320x180:r=10:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-an', '-movflags', '+faststart', '-y', source], { timeout: 30_000 });
  process.env.ECHA_FFMPEG_PATH = ffmpeg;
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Video fixture');
  const conversation = store.createConversation(project.id, 'Frame fixture');
  const other = store.createProject('Other video fixture');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app, extractionStatuses: number[] = [], imageSaveStatuses: number[] = [], mutations: string[] = [];
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const url = new URL(request.url);
    if (request.method !== 'GET') {
      if (request.method === 'POST' && url.pathname === `/v1/projects/${project.id}/video/frames` && url.search === '?seconds=1') {
        const response = await api.fetch(request); extractionStatuses.push(response.status); return response;
      }
      if (request.method === 'POST' && url.pathname === `/v1/projects/${project.id}/image-assets` && !url.search) {
        const response = await api.fetch(request); imageSaveStatuses.push(response.status); return response;
      }
      mutations.push(url.pathname); return new Response(null, { status: 403 });
    }
    return api.fetch(request);
  } });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  let approvals = 0, imageApprovals = 0;
  page = await createPage(browser.client, origin + '/', undefined, request => {
    if (request.method !== 'POST' || typeof request.url !== 'string') return false;
    const url = new URL(request.url);
    if (url.origin !== origin) return false;
    if (!approvals && request.contentType === 'video/mp4' && url.pathname === `/v1/projects/${project.id}/video/frames` && url.search === '?seconds=1') {
      approvals++; return true;
    }
    if (!imageApprovals && request.contentType?.startsWith('multipart/form-data;') && url.pathname === `/v1/projects/${project.id}/image-assets` && !url.search) {
      imageApprovals++; return true;
    }
    return false;
  });
  const client = browser.client, session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const e=document.querySelector(${JSON.stringify(selector)}); if(!e || e.disabled)return false;e.focus();e.click();return true;})()`), true);
  }
  async function button(label: string) {
    assert.equal(await read<boolean>(`(() => {const b=[...document.querySelectorAll('.video-frame-capture button')].find(x=>x.textContent===${JSON.stringify(label)});if(!b || b.disabled)return false;b.focus();b.click();return true})()`), true);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()"); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button'); await until("document.querySelector('#workspace-chat')", 'navigation');
  async function selectProject(id: string) {
    await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(id)}`, 'project selection');
  }
  await selectProject(project.id); await click('#workspace-chat');
  await until("document.querySelector('.composer-media-capture')", 'capture disclosure');
  await read("document.querySelector('.composer-media-capture').open=true");
  await until("document.querySelector('.video-frame-capture fieldset:not(:disabled)')", 'configured frame extraction');
  assert.equal(await read("document.querySelector('.video-frame-capture input[type=checkbox]').checked"), false);
  const doc = await client.send('DOM.getDocument', {}, session);
  const input = await client.send('DOM.querySelector', { nodeId: (doc.root as { nodeId: number }).nodeId, selector: '.video-frame-capture input[type=file]' }, session);
  assert.ok(input.nodeId);
  await client.send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [source] }, session);
  await until("document.querySelector('.video-frame-capture')?.textContent.includes('synthetic.mp4')", 'source selected');
  await until("document.querySelector('video[aria-label=\"Local video preview\"]')?.duration >= 2", 'local video metadata');
  assert.deepEqual(extractionStatuses, []);
  await click('.video-frame-capture input[type=checkbox]');
  assert.equal(await read("document.querySelector('.video-frame-capture input[type=checkbox]').checked"), true);
  await read(`(() => {const e=document.querySelector('.video-frame-capture input[type=number]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'1');e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until("document.querySelector('.video-frame-capture input[type=checkbox]')?.checked === false", 'timestamp invalidates consent');
  await until("Math.abs(document.querySelector('video[aria-label=\"Local video preview\"]')?.currentTime - 1) < 0.1", 'local preview seek');
  await button('Use preview position');
  await until("document.querySelector('.video-frame-capture input[type=number]')?.value === '1'", 'preview position selected');
  await click('.video-frame-capture input[type=checkbox]'); await button('Extract frame');
  await until("document.querySelector('.video-frame-preview img')?.naturalWidth === 320", 'real extracted frame');
  await until("document.activeElement === document.querySelector('.video-frame-preview h4')", 'review heading focus');
  assert.equal(await read("document.querySelector('.video-frame-preview')?.getAttribute('aria-label')"), 'Review extracted frame');
  assert.equal(await read("document.querySelector('.video-frame-preview img').naturalHeight"), 180);
  assert.deepEqual(extractionStatuses, [200]); assert.equal(approvals, 1);
  assert.deepEqual(imageSaveStatuses, [], 'Extracting a frame does not automatically save it');
  await read(`(() => {const e=document.querySelector('.video-frame-preview .project-image-save input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'Reviewed video frame');
    e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('.video-frame-preview .project-image-save button');
  await until("document.querySelector('.video-frame-preview .project-image-save')?.textContent.includes('Image saved to the project library')", 'explicit frame save');
  assert.deepEqual(imageSaveStatuses, [201]); assert.equal(imageApprovals, 1);
  const saved = await (await api.request(`/v1/projects/${project.id}/image-assets`, { headers: { authorization: `Bearer ${token}` } })).json() as { assets: Array<{ title: string; width: number; height: number }> };
  assert.equal(saved.assets.length, 1); assert.deepEqual([saved.assets[0]?.title, saved.assets[0]?.width, saved.assets[0]?.height], ['Reviewed video frame', 320, 180]);
  const foreign = await (await api.request(`/v1/projects/${other.id}/image-assets`, { headers: { authorization: `Bearer ${token}` } })).json() as { assets: unknown[] };
  assert.deepEqual(foreign.assets, []);
  await button('Add frame to draft');
  await until("document.querySelector('.attachment-staging')?.textContent.includes('video-frame.png')", 'draft staging');
  await until("document.activeElement === document.querySelector('.video-frame-capture input[type=number]')", 'timestamp focus after adding');
  await button('Clear video');
  await until("document.activeElement === document.querySelector('.video-frame-capture input[type=file]')", 'file focus after clearing');
  assert.equal(await read("document.querySelector('.video-frame-capture input[type=file]').value"), '');
  assert.equal(await read("document.querySelector('.video-frame-capture input[type=checkbox]').checked"), false);
  await client.send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [source] }, session);
  await until("document.querySelector('.video-frame-capture')?.textContent.includes('synthetic.mp4')", 'same file selected again');
  assert.deepEqual(mutations, [], 'No attachment upload or message send');
  await click('#workspace-home');
  await until("document.querySelector('#project-context-select')", 'project selector');
  await selectProject(other.id);
  await until("!document.querySelector('.video-frame-preview') && !document.querySelector('.attachment-staging')", 'scope cleanup');
  assert.equal(store.getConversation(project.id, conversation.id)?.id, conversation.id);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realFfmpeg: true,
    scopedApprovals: approvals, extractionStatuses, imageSaveStatuses, projectScopedSave: true, preview: '320x180 PNG', explicitConsent: true, reviewFocus: true,
    fileReselection: true, stagedWithoutUpload: true, scopeCleanup: true }));
} catch (error) { failure = error; }
finally {
  if (previous === undefined) delete process.env.ECHA_FFMPEG_PATH; else process.env.ECHA_FFMPEG_PATH = previous;
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try {
    if ('closeAllConnections' in server) server.closeAllConnections();
    const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok()));
  } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) {
    if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`);
    else failure = new AggregateError(errors, 'Isolated cleanup failed');
  }
}
if (failure) throw failure;
