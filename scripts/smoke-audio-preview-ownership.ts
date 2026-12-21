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
import { ModelRegistry } from '../src/models.js';

// Real production UI with a generated WAV. Microphone permission is denied.
const executable = discoverBrowserExecutable(); assert.ok(executable);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-preview-ownership-'));
const store = new Store(join(directory, 'echa.db'));
const project = store.createProject('Preview ownership fixture');
store.createConversation(project.id, 'Preview conversation');
const token = randomBytes(32).toString('hex');
const registry = new ModelRegistry([{ id: 'fixture', kind: 'local', baseUrl: 'http://127.0.0.1:1/v1' }],
  (async (input: RequestInfo | URL) => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture', capabilities: ['chat'] }] });
    if (String(input).endsWith('/api/tags')) return Response.json({ models: [] });
    throw new Error('Inference disabled');
  }) as typeof fetch);
const app = createApi(store, token, registry, resolve('web/dist'));
const server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => app.fetch(request) });
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  if (!server.address()) await new Promise<void>((ok, fail) => { server.once('listening', ok); server.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:' + address.port;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin);
  const client = browser.client, session = page.sessionId;
  await client.send('Browser.setPermission', { permission: { name: 'microphone' }, setting: 'denied', origin });
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) { if (await read<boolean>(expression)) return; await delay(100); }
    throw new Error('Timed out: ' + label);
  }
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until("!!document.querySelector('#workspace-chat')", 'navigation');
  await read("document.querySelector('#workspace-chat').click()");
  await until("[...document.querySelectorAll('summary')].some(x => x.textContent.trim() === 'Transcribe a local audio file')", 'audio import');
  await read("[...document.querySelectorAll('summary')].find(x => x.textContent.trim() === 'Transcribe a local audio file').click()");
  await until("!!document.querySelector('.audio-transcription-import input[type=file]')", 'file input');
  await until("!!document.querySelector('[aria-label=\"Start local push-to-talk\"]:not(:disabled)')", 'enabled capture');
  await read(`(() => {
    const count = 16000, bytes = new ArrayBuffer(44 + count * 2), v = new DataView(bytes);
    const put = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
    put(0, 'RIFF'); v.setUint32(4, 36 + count * 2, true); put(8, 'WAVE'); put(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    put(36, 'data'); v.setUint32(40, count * 2, true);
    const transfer = new DataTransfer(); transfer.items.add(new File([bytes], 'fixture.wav', { type: 'audio/wav' }));
    const input = document.querySelector('.audio-transcription-import input[type=file]');
    input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await until("!!document.querySelector('audio[aria-label=\"Local audio preview\"]')", 'preview');
  const playback = await client.send('Runtime.evaluate', { expression: `(async () => {
    const audio = document.querySelector('audio[aria-label="Local audio preview"]'); audio.loop = true; await audio.play(); return !audio.paused;
  })()`, awaitPromise: true, returnByValue: true, userGesture: true }, session);
  assert.equal((playback.result as { value?: unknown })?.value, true, 'Preview started');
  await until("document.querySelector('audio[aria-label=\"Local audio preview\"]')?.paused === false", 'active preview');
  await until("!!document.querySelector('[aria-label=\"Interrupt speech playback\"]')", 'playback ownership registered');
  const capture = await client.send('Runtime.evaluate', { expression: `(() => {
    const button = document.querySelector('[aria-label="Start local push-to-talk"]');
    if (!button || button.disabled) return false;
    button.click(); return true;
  })()`, returnByValue: true, userGesture: true }, session);
  assert.equal((capture.result as { value?: unknown })?.value, true, 'Capture control enabled');
  await until("document.querySelector('audio[aria-label=\"Local audio preview\"]').paused", 'preview paused on capture').catch(async error => {
    const details = await read("JSON.stringify({status:document.querySelector('.push-to-talk-status')?.textContent, paused:document.querySelector('audio[aria-label=\"Local audio preview\"]')?.paused, button:document.querySelector('.push-to-talk-button')?.getAttribute('aria-label')})");
    throw new Error(error.message + ': ' + details);
  });
  await until("!!document.querySelector('.push-to-talk-status[role=alert]')", 'permission denial');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    realGeneratedWavPlayback: true, captureAttemptPausedPreview: true, microphonePermission: 'denied',
    limitation: 'No physical microphone or speaker was used.' }));
} finally {
  page?.close(); await browser?.close(); app.dispose();
  if ('closeAllConnections' in server) server.closeAllConnections();
  await new Promise<void>((ok, fail) => server.close(error => error ? fail(error) : ok()));
  store.close(); await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
