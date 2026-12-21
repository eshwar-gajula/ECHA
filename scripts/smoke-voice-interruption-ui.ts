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

// No physical device is opened. The browser receives a locally generated silent audio track.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-voice-interruption-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Synthetic voice fixture');
  store.createConversation(project.id, 'Voice fixture');
  let inferenceRequests = 0;
  const registry = new ModelRegistry([{ id: 'local-fixture', kind: 'local', baseUrl: 'http://127.0.0.1:1/v1' }],
    (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/models')) return Response.json({ data: [{ id: 'catalog-only', capabilities: ['chat'] }] });
      if (url.endsWith('/api/tags')) return Response.json({ models: [] });
      inferenceRequests++; throw new Error('Inference disabled for this smoke');
    }) as typeof fetch);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const localServer = server;
  if (!localServer.address()) await new Promise<void>((ok, fail) => { localServer.once('listening', ok); localServer.once('error', fail); });
  const address = localServer.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}`);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 250; i++) { if (await read<boolean>(expression)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until("!!document.querySelector('#workspace-chat')", 'navigation');
  await read("document.querySelector('#workspace-chat').click()");
  await until("!!document.querySelector('[aria-label=\"Start local push-to-talk\"]:not(:disabled)')", 'voice controls');
  // Replace capture before opening the UI. This never invokes the host microphone.
  await read(`(() => {
    window.__voiceFixture = { calls: 0, tracks: [], contexts: [] };
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async constraints => {
      const f = window.__voiceFixture; f.calls++;
      if (!constraints.audio || constraints.video) throw new Error('Unexpected capture constraints');
      const context = new AudioContext(), destination = context.createMediaStreamDestination();
      const track = destination.stream.getAudioTracks()[0];
      const getSettings = track.getSettings.bind(track);
      track.getSettings = () => ({ ...getSettings(), echoCancellation: false });
      f.tracks.push(track); f.contexts.push(context);
      return destination.stream;
    }});
    Object.defineProperty(window, 'AudioWorkletNode', { configurable: true, value: undefined });
  })()`);
  await read("document.querySelector('.voice-device-settings summary').click()");
  await until("!!document.querySelector('.voice-device-settings input[type=checkbox]')", 'interruption consent');
  assert.equal(await read("document.querySelector('.voice-device-settings input[type=checkbox]').checked"), false);
  assert.equal(await read("window.__voiceFixture.calls"), 0);
  await read("document.querySelector('.voice-device-settings input[type=checkbox]').click()");
  await until("document.querySelector('.voice-device-settings input[type=checkbox]').checked", 'explicit opt-in');
  await read("document.querySelector('[aria-label=\"Start local push-to-talk\"]').click()");
  await until("!!document.querySelector('[aria-label=\"Stop and transcribe voice message\"]')", 'synthetic capture');
  await until("document.querySelector('.push-to-talk-status')?.textContent.includes('Live preview is unavailable')", 'safe fallback notice');
  assert.equal(await read("document.querySelector('.voice-device-settings input[type=checkbox]').disabled"), true);
  await read("document.querySelector('[aria-label=\"Cancel and discard voice input\"]').click()");
  await until("!!document.querySelector('[aria-label=\"Start local push-to-talk\"]')", 'cancelled capture');
  assert.equal(await read("window.__voiceFixture.tracks.every(t => t.readyState === 'ended')"), true);
  assert.equal(await read("document.querySelector('#message-draft').value"), '');
  assert.equal(await read("window.__voiceFixture.calls"), 1);
  await read("Promise.all(window.__voiceFixture.contexts.map(c => c.close()))");
  assert.equal(inferenceRequests, 0);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, defaultOff: true,
    explicitConsent: true, unavailableDetectionFallback: true, cancelledTracksReleased: true, inferenceRequests,
    limitation: 'Synthetic silent stream only. Physical microphone, echo cancellation and live speech detection were not verified.' }));
} catch (error) { failure = error; }
finally {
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
