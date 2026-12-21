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

// Production assets and real composer. Browser permission APIs return synthetic
// canvas streams, so this never accesses a physical camera, screen or microphone.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-media-capture-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
let stage = 'fixture';
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Capture smoke project');
  const other = store.createProject('Other capture project');
  const first = store.createConversation(project.id, 'Capture first');
  const second = store.createConversation(project.id, 'Capture second');
  const token = randomBytes(32).toString('hex');
  const imageSaveStatuses: number[] = [], mutations: string[] = [];
  let imageApprovals = 0;
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === `/v1/projects/${project.id}/image-assets` && !url.search) {
      const response = await api.fetch(request); imageSaveStatuses.push(response.status); return response;
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      mutations.push(url.pathname); return new Response(null, { status: 403 });
    }
    return api.fetch(request);
  } });
  const localServer = server;
  if (!localServer.address()) await new Promise<void>((ok, fail) => { localServer.once('listening', ok); localServer.once('error', fail); });
  const address = localServer.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  // Permit only the single explicit project image save. All other writes are denied.
  page = await createPage(browser.client, origin, undefined, request => {
    const url = new URL(request.url);
    if (url.origin !== origin) return false;
    if (request.method === 'GET' || request.method === 'HEAD') return true;
    if (!imageApprovals && request.method === 'POST' && request.contentType?.startsWith('multipart/form-data;') &&
      url.pathname === `/v1/projects/${project.id}/image-assets` && !url.search) { imageApprovals++; return true; }
    return false;
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  assert.ok(client.supportsCommand('Page.addScriptToEvaluateOnNewDocument'));
  await client.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    (() => {
      const fixture = { calls: [], tracks: [], hold: false, release: null };
      Object.defineProperty(window, '__mediaFixture', { value: fixture });
      const acquire = async (kind, constraints) => {
        fixture.calls.push({ kind, constraints });
        const canvas = document.createElement('canvas');
        canvas.width = 320; canvas.height = 180;
        const context = canvas.getContext('2d');
        let tick = 0;
        const draw = () => {
          context.fillStyle = kind === 'camera' ? '#276a9e' : '#6e4c9a';
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.fillStyle = '#fff'; context.fillText(String(++tick), 10, 20);
        };
        draw();
        const stream = canvas.captureStream(12);
        const track = stream.getVideoTracks()[0];
        fixture.tracks.push(track);
        const timer = setInterval(() => {
          if (track.readyState === 'ended') { clearInterval(timer); return; }
          draw();
        }, 80);
        if (fixture.hold) await new Promise(resolve => { fixture.release = resolve; });
        return stream;
      };
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: c => acquire('camera', c) });
      Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { configurable: true, value: c => acquire('screen', c) });
    })();
  ` }, session);
  await client.send('Page.reload', {}, session);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 250; i++) {
      if (await read<boolean>(`Boolean(${expression})`)) return;
      await delay(100);
    }
    const diagnostic = await read<string>(`JSON.stringify({ capture: document.querySelector('.media-capture')?.innerText,
      open: [...document.querySelectorAll('details')].filter(e => e.className.includes('capture')).map(e => [e.className, e.open, e.querySelector('summary')?.textContent]),
      parent: document.querySelector('.media-capture')?.parentElement?.outerHTML.slice(0, 200),
      controls: [...document.querySelectorAll('.media-capture button')].map(e => [e.textContent, e.disabled]),
      selected: document.querySelector('.conversation-item.selected')?.textContent,
      project: document.querySelector('#project-context-select')?.selectedOptions[0]?.textContent })`);
    throw new Error(`Timed out waiting for ${label}: ${diagnostic}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e || e.disabled) return false; e.click(); return true; })()`), true, `Enabled control: ${selector}`);
  }
  async function button(label: string) {
    assert.equal(await read<boolean>(`(() => { const e = [...document.querySelectorAll('.media-capture button')].find(x => x.textContent.trim() === ${JSON.stringify(label)}); if (!e || e.disabled) return false; e.click(); return true; })()`), true, `Enabled button: ${label}`);
  }
  const details = '[data-image-capture]';
  const trackState = (index: number) => `window.__mediaFixture.tracks[${index}]?.readyState`;
  stage = 'unlock and composer';
  // Page.reload can return before the previous document has been replaced.
  // Wait for the injected fixture in the new document before entering the token.
  await until("window.__mediaFixture && document.querySelector('#api-token')", 'reloaded unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("document.querySelector('#workspace-chat')", 'navigation');
  await until("document.querySelector('#project-context-select')", 'project selector');
  await read(`(() => {const e=document.querySelector('#project-context-select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});
    e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(project.id)}`, 'project selection');
  await click('#workspace-chat');
  await until("[...document.querySelectorAll('.composer-media-capture')].some(e => e.querySelector('summary')?.textContent === 'Capture camera, screen or video frame')", 'capture disclosure');
  await read("[...document.querySelectorAll('.composer-media-capture')].find(e => e.querySelector('summary')?.textContent === 'Capture camera, screen or video frame').dataset.imageCapture = 'true'");
  assert.equal(await read<number>('window.__mediaFixture.calls.length'), 0);
  await read(`document.querySelector('${details}').open = true`);
  await until(`document.querySelector('${details}').open && [...document.querySelectorAll('.media-capture button')].every(x => !x.disabled)`, 'enabled capture controls');
  assert.equal(await read<number>('window.__mediaFixture.calls.length'), 0, 'Opening the panel must not acquire media');
  stage = 'camera preview and capture';
  await button('Open camera preview');
  await until("document.querySelector('video[aria-label=\"Camera live preview\"]')?.readyState >= 2", 'camera preview');
  assert.equal(await read(trackState(0)), 'live');
  assert.deepEqual(await read('window.__mediaFixture.calls[0]'), { kind: 'camera', constraints: { video: true, audio: false } });
  await button('Capture image');
  await until("document.querySelector('[aria-label=\"Review captured image\"] img')?.complete", 'camera image review');
  assert.equal(await read(trackState(0)), 'ended', 'Capture releases the camera before review');
  assert.equal(await read("document.querySelectorAll('.attachment-staging li').length"), 0, 'Review does not stage the image');
  await until("document.activeElement === document.querySelector('.media-capture-review h4')", 'review heading focus');
  assert.deepEqual(imageSaveStatuses, [], 'Review does not save the image');
  await read(`(() => {const e=document.querySelector('.media-capture-review .project-image-save input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'Reviewed camera capture');
    e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('.media-capture-review .project-image-save button');
  await until("document.querySelector('.media-capture-review .project-image-save')?.textContent.includes('Image saved to the project library')", 'explicit image save');
  assert.deepEqual(imageSaveStatuses, [201]); assert.equal(imageApprovals, 1);
  const saved = await (await api.request(`/v1/projects/${project.id}/image-assets`, { headers: { authorization: `Bearer ${token}` } })).json() as { assets: Array<{ title: string; width: number; height: number }> };
  assert.deepEqual(saved.assets.map(a => [a.title, a.width, a.height]), [['Reviewed camera capture', 320, 180]]);
  const foreign = await (await api.request(`/v1/projects/${other.id}/image-assets`, { headers: { authorization: `Bearer ${token}` } })).json() as { assets: unknown[] };
  assert.deepEqual(foreign.assets, [], 'Image stays in the selected project');
  await button('Add image to draft');
  await until("document.querySelector('.attachment-staging')?.textContent.includes('camera-capture.png')", 'staged camera image');
  assert.equal(await read(trackState(0)), 'ended', 'Capture releases the camera');
  assert.equal(await read("document.querySelector('.attachment-staging')?.textContent.includes('Ready to upload')"), true);
  assert.deepEqual(imageSaveStatuses, [201], 'Staging must not upload or send the image');
  stage = 'screen cancel and panel close';
  await button('Choose screen to preview');
  await until("document.querySelector('video[aria-label=\"Screen live preview\"]')?.readyState >= 2", 'screen preview');
  assert.deepEqual(await read('window.__mediaFixture.calls[1]'), { kind: 'screen', constraints: { video: true, audio: false } });
  await button('Capture image');
  await until("document.querySelector('img[alt=\"Screen image captured for review\"]')", 'screen review');
  await button('Discard image');
  await until(`${trackState(1)} === 'ended' && !document.querySelector('.media-capture-review')`, 'screen discard');
  assert.equal(await read("document.querySelector('.attachment-staging')?.textContent.includes('screen-capture.png') ?? false"), false, 'Discard does not stage screen image');
  await button('Open camera preview');
  await until("document.querySelector('video[aria-label=\"Camera live preview\"]')?.readyState >= 2", 'second camera preview');
  await click(`${details} summary`);
  await until(`${trackState(2)} === 'ended'`, 'disclosure cleanup');
  assert.equal(await read<number>('window.__mediaFixture.calls.length'), 3);
  stage = 'scope change with pending permission';
  await click(`${details} summary`);
  await until("document.querySelector('.media-capture button:not(:disabled)')", 'capture controls reopened');
  await read('window.__mediaFixture.hold = true');
  await button('Choose screen to preview');
  await until("typeof window.__mediaFixture.release === 'function'", 'pending permission');
  const current = await read<string | null>("document.querySelector('.conversation-item.selected')?.getAttribute('data-conversation-id')");
  const target = current === first.id ? second.id : first.id;
  await click(`[data-conversation-id="${target}"]`);
  await until(`document.querySelector('[data-conversation-id="${target}"]')?.classList.contains('selected')`, 'conversation switch');
  await read('window.__mediaFixture.release()');
  await until(`${trackState(3)} === 'ended'`, 'late permission cleanup');
  assert.equal(await read("document.querySelectorAll('.attachment-staging li').length"), 0, 'Draft attachments must not cross conversations');
  assert.deepEqual(imageSaveStatuses, [201], 'Discard and scope changes do not save images');
  assert.deepEqual(mutations, [], 'No draft upload or message send');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    syntheticStreams: 4, noAcquisitionBeforeAction: true, audioRequested: false, cameraPngStaged: true,
    cancelledAndClosedTracks: true, latePermissionStoppedOnScopeChange: true, imageSaveStatuses, projectScopedSave: true, mutations,
    limitation: 'Synthetic canvas streams only. Physical devices and browser permission dialogs were not exercised.' }));
} catch (error) {
  failure = new Error(`Media capture UI smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error });
} finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try {
    if ('closeAllConnections' in server) server.closeAllConnections();
    const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok()));
  } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) {
    if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`);
    else failure = new AggregateError(errors, 'Isolated cleanup failed');
  }
}
if (failure) throw failure;
