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

// Production assets and real UI; the browser receives synthetic input devices and
// a generated silent MediaStream. No physical microphone or inference is used.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'Installed Chrome or Edge required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-wake-device-'));
const store = new Store(join(directory, 'echa.db'));
const project = store.createProject('Wake device fixture');
store.createConversation(project.id, 'Wake device conversation');
let inference = 0;
const registry = new ModelRegistry([{ id: 'fixture', kind: 'local', baseUrl: 'http://127.0.0.1:1/v1' }],
  (async (input: RequestInfo | URL) => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture', capabilities: ['chat'] }] });
    if (String(input).endsWith('/api/tags')) return Response.json({ models: [] });
    inference++; throw new Error('Inference disabled');
  }) as typeof fetch);
const token = randomBytes(32).toString('hex');
const app = createApi(store, token, registry, resolve(process.env.ECHA_SMOKE_WEB_DIR ?? 'web/dist'));
const server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => app.fetch(request) });
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  if (!server.address()) await new Promise<void>((ok, fail) => { server.once('listening', ok); server.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, 'http://127.0.0.1:' + address.port + '/');
  const client = browser.client, session = page.sessionId;
  await client.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    (() => {
      const media = navigator.mediaDevices;
      if (!media) return;
      const state = window.__wakeFixture = { ids: ['desk', 'headset'], requests: [], tracks: [], contexts: [] };
      media.enumerateDevices = async () => state.ids.map(id => ({ kind: 'audioinput', deviceId: id, label: id }));
      media.getUserMedia = async constraints => {
        state.requests.push(constraints.audio?.deviceId?.exact || 'default');
        const context = new AudioContext();
        const output = context.createMediaStreamDestination();
        state.contexts.push(context); state.tracks.push(...output.stream.getTracks());
        return output.stream;
      };
    })();
  ` }, session);
  await client.send('Page.reload', {}, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) { if (await read<boolean>(expression)) return; await delay(100); }
    throw new Error('Timed out: ' + label);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) return false; el.click(); return true; })()`), true);
  }
  async function summary(text: string) {
    assert.equal(await read<boolean>(`(() => { const el = [...document.querySelectorAll('summary')].find(x => x.textContent.trim() === ${JSON.stringify(text)}); if (!el) return false; el.click(); return true; })()`), true);
  }
  await until("!!document.querySelector('#api-token') && !!window.__wakeFixture", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("!!document.querySelector('#workspace-chat')", 'navigation');
  await click('#workspace-chat');
  await until("[...document.querySelectorAll('summary')].some(x => x.textContent.trim() === 'Wake phrase settings')", 'wake controls');
  await summary('Wake phrase settings');
  await until("[...document.querySelectorAll('summary')].some(x => x.textContent.trim() === 'Wake microphone settings')", 'microphone settings');
  await summary('Wake microphone settings');
  await until("[...document.querySelectorAll('select')].some(x => [...x.options].some(o => o.value === 'device:headset'))", 'device enumeration');
  await read(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Listen for wake phrase'); if (!b) throw Error(); b.click(); })()`);
  await until("window.__wakeFixture.requests.includes('default') && document.body.textContent.includes('Listening locally')", 'default capture');
  await read("navigator.mediaDevices.dispatchEvent(new Event('devicechange'))");
  await until("document.body.textContent.includes('The default microphone may have changed')", 'default device change');
  await until("window.__wakeFixture.tracks.every(t => t.readyState === 'ended')", 'default capture stopped');
  assert.equal(await read(`[...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Listen for wake phrase').disabled`), true);
  await read(`(() => { const s = [...document.querySelectorAll('select')].find(x => [...x.options].some(o => o.value === 'device:headset')); s.value = 'device:headset'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await until("document.body.textContent.includes('Microphone selection updated.')", 'selection');
  await read(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Listen for wake phrase'); if (!b || b.disabled) throw Error(); b.click(); })()`);
  await until("window.__wakeFixture.requests.includes('headset') && document.body.textContent.includes('Listening locally')", 'selected capture');
  await read("navigator.mediaDevices.enumerateDevices = async () => { throw Error('unavailable') }; navigator.mediaDevices.dispatchEvent(new Event('devicechange'))");
  await until("document.body.textContent.includes('Microphone options could not be verified')", 'failed verification');
  await until("window.__wakeFixture.tracks.every(t => t.readyState === 'ended')", 'unverifiable capture stopped');
  await read("navigator.mediaDevices.enumerateDevices = async () => window.__wakeFixture.ids.map(id => ({kind:'audioinput',deviceId:id,label:id})); window.__wakeFixture.ids = ['desk']; [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Refresh wake microphones').click()");
  await until("[...document.querySelectorAll('option')].some(x => x.value === 'device:desk') && ![...document.querySelectorAll('option')].some(x => x.value === 'device:headset')", 'replacement inventory');
  /* The removed-device workflow also requires an explicit replacement. */
  await read(`(() => { const s = [...document.querySelectorAll('select')].find(x => [...x.options].some(o => o.value === 'device:desk')); s.value = 'device:desk'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await until("document.body.textContent.includes('Microphone selection updated.')", 'replacement selection');
  await read(`(() => { const s = [...document.querySelectorAll('select')].find(x => [...x.options].some(o => o.value === 'device:desk')); s.value = 'default'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await read(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Listen for wake phrase'); if (!b || b.disabled) throw Error(); b.click(); })()`);
  await until("window.__wakeFixture.tracks.some(t => t.readyState === 'live') && document.body.textContent.includes('Listening locally')", 'default restart');
  await read("navigator.mediaDevices.dispatchEvent(new Event('devicechange'))");
  await until("window.__wakeFixture.tracks.every(t => t.readyState === 'ended')", 'final capture stopped');
  assert.equal(inference, 0);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    syntheticDevices: true, defaultChangeStopsCapture: true, failedEnumerationStopsCapture: true, replacementRequired: true, inferenceRequests: inference,
    limitation: 'Synthetic MediaStream only. Physical device and acoustic behavior remain unverified.' }));
} finally {
  page?.close(); await browser?.close(); app.dispose();
  if ('closeAllConnections' in server) server.closeAllConnections();
  await new Promise<void>((ok, fail) => server.close(error => error ? fail(error) : ok()));
  store.close(); await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
