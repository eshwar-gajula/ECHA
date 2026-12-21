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
import { Store } from '../src/storage.js';

// Production UI with synthetic output devices and a test-only speech worker.
// This smoke verifies routing controls, and makes no audible or model inference claim.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'Installed Chrome or Edge required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-speaker-routing-'));
const store = new Store(join(directory, 'echa.db'));
const project = store.createProject('Speaker fixture');
const conversation = store.createConversation(project.id, 'Speaker conversation');
store.addMessage(project.id, conversation.id, 'assistant', 'Speaker routing acceptance fixture.');
const token = randomBytes(32).toString('hex');
const app = createApi(store, token, undefined, resolve('web/dist'));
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
      const state = window.__speakerFixture = { ids: ['desk', 'headset'], sinks: [] };
      navigator.mediaDevices.enumerateDevices = async () => state.ids.map(id => ({ kind: 'audiooutput', deviceId: id, label: id }));
      HTMLMediaElement.prototype.setSinkId = async function(id) { state.sinks.push(id); };
      const NativeWorker = window.Worker;
      window.Worker = class {
        constructor(url, options) {
          if (!String(url).includes('local-speech-output-worker')) return new NativeWorker(url, options);
          this.onmessage = null;
        }
        postMessage(message) {
          if (message.type !== 'synthesize') return;
          queueMicrotask(() => this.onmessage?.({ data: { type: 'result', requestId: message.requestId,
            sampleRate: 24000, samples: new Float32Array(2400).buffer } }));
        }
        terminate() {}
      };
    })();
  ` }, session);
  await client.send('Page.reload', {}, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) { if (await read<boolean>(expression)) return; await delay(100); }
    throw new Error('Timed out: ' + label);
  }
  await until("!!document.querySelector('#api-token') && !!window.__speakerFixture", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until("!!document.querySelector('#workspace-chat')", 'navigation');
  await read("document.querySelector('#workspace-chat').click()");
  await until("!!document.querySelector('button[data-local-speech-output]')", 'answer');
  await read(`[...document.querySelectorAll('summary')].find(x => x.textContent.trim() === 'Speaker settings').click()`);
  await until("[...document.querySelectorAll('select')].some(x => [...x.options].some(o => o.value === 'device:headset'))", 'speaker list');
  await read(`(() => { const s = [...document.querySelectorAll('select')].find(x => [...x.options].some(o => o.value === 'device:headset')); s.value = 'device:headset'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await until("document.body.textContent.includes('Speaker selection updated.')", 'selection');
  await read("document.querySelector('button[data-local-speech-output]').click()");
  await until("!!document.querySelector('.local-speech-player audio[controls]') && window.__speakerFixture.sinks.includes('headset')", 'routed audio');
  await read("window.__speakerFixture.ids = ['desk']; navigator.mediaDevices.dispatchEvent(new Event('devicechange'))");
  await until("document.body.textContent.includes('Selected speaker was removed') && !document.querySelector('.local-speech-player audio')", 'removed output');
  assert.equal(await read("document.querySelector('button[data-local-speech-output]').disabled"), true);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, syntheticDevices: true,
    syntheticSpeechWorker: true, selectedSinkApplied: true, removalDiscardsAudio: true, replacementRequired: true,
    limitation: 'No physical speaker, acoustic output or model inference was tested.' }));
} finally {
  page?.close(); await browser?.close(); app.dispose();
  if ('closeAllConnections' in server) server.closeAllConnections();
  await new Promise<void>((ok, fail) => server.close(error => error ? fail(error) : ok()));
  store.close(); await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
