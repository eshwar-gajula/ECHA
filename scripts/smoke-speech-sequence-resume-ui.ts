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

const executable = discoverBrowserExecutable(); assert.ok(executable);
const directory = await mkdtemp(join(tmpdir(), 'echa-speech-sequence-'));
const store = new Store(join(directory, 'echa.db'));
const project = store.createProject('Speech sequence fixture');
const conversation = store.createConversation(project.id, 'Speech sequence');
const token = randomBytes(32).toString('hex');
const ttsDirectory = resolve('.data/echa-local-speech/transformers-cache/onnx-community/Kokoro-82M-v1.0-ONNX/1939ad2a8e416c0acfeecc08a694d14ef25f2231');
const app = createApi(store, token, new ModelRegistry([]), resolve(process.env.ECHA_SMOKE_WEB_DIR ?? 'web/dist'), undefined, undefined, undefined, undefined, undefined, ttsDirectory);
const server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => app.fetch(request) });
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  if (!server.address()) await new Promise<void>((ok, fail) => { server.once('listening', ok); server.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const fixture = 'ECHA sequence fixture. ' + 'This sentence is read locally in a bounded section. '.repeat(140);
  const response = await fetch(`${origin}/v1/projects/${project.id}/conversations/${conversation.id}/messages`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') },
    body: JSON.stringify({ role: 'assistant', content: fixture })
  });
  assert.equal(response.status, 201);
  browser = await launchIsolatedBrowser(executable); page = await createPage(browser.client, origin);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string, timeout = 30000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) { if (await read<boolean>(expression)) return; await delay(250); }
    throw new Error('Timed out: ' + label);
  }
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until("!!document.querySelector('#workspace-chat')", 'navigation');
  await read("document.querySelector('#workspace-chat').click()");
  const conversationSelector = `.conversation-item[data-conversation-id="${conversation.id}"]`;
  await until(`!!document.querySelector(${JSON.stringify(conversationSelector)})`, 'seeded conversation');
  await read(`document.querySelector(${JSON.stringify(conversationSelector)}).click()`);
  const message = `Array.from(document.querySelectorAll('article.message.assistant')).find(x=>x.textContent.includes('ECHA sequence fixture'))`;
  const sequence = `(${message}) && Array.from((${message}).querySelectorAll('button')).find(x=>x.textContent.trim()==='Read remaining sections in sequence')`;
  await until(`!!(${sequence})`, 'sequence control');
  assert.equal(await read(`!(${message}).querySelector('audio')`), true, 'No autoplay before consent');
  await client.send('Runtime.evaluate', { expression: `(${sequence}).click()`, userGesture: true, returnByValue: true }, session);
  await until(`!!(${message})?.querySelector('audio[controls]')`, 'first local synthesis', 240000);
  await until(`(${message}).querySelector('audio').paused === false || (${message}).textContent.includes('Playback was blocked')`, 'playback or browser restriction', 15000);
  // Browser pause events exercise the real player without a physical speaker.
  await read(`(${message}).querySelector('audio').pause()`);
  await until(`!!Array.from((${message}).querySelectorAll('button')).find(x=>x.textContent.trim()==='Resume section sequence')`, 'resume action');
  const original = await read<string>(`(${message}).querySelector('audio').src`);
  await client.send('Runtime.evaluate', { expression: `Array.from((${message}).querySelectorAll('button')).find(x=>x.textContent.trim()==='Resume section sequence').click()`, userGesture: true, returnByValue: true }, session);
  await until(`(${message}).querySelector('audio').paused === false`, 'resumed playback');
  assert.equal(await read<string>(`(${message}).querySelector('audio').src`), original, 'resume reuses the prepared audio');
  // Dispatch an end event to exercise the next-section transition without a physical speaker.
  await read(`(() => { const a=(${message}).querySelector('audio'); a.dispatchEvent(new Event('ended')); })()`);
  await until(`(${message})?.querySelector('.local-speech-section select')?.value === '1'`, 'second section selected');
  await until(`!!(${message})?.querySelector('audio[controls]')`, 'second local synthesis', 240000);
  await read(`Array.from((${message}).querySelectorAll('button')).find(x=>x.textContent.trim()==='Stop section sequence').click()`);
  await until(`!(${message})?.querySelector('audio')`, 'audio discarded');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, realLocalKokoro: true,
    explicitSequence: true, pausedAndResumedSameAudio: true, advancedToSecondSection: true, stoppedAndDiscarded: true, physicalSpeakerVerified: false }));
} finally {
  page?.close(); await browser?.close(); await app.dispose();
  if ('closeAllConnections' in server) server.closeAllConnections();
  await new Promise<void>((ok, fail) => server.close(error => error ? fail(error) : ok()));
  store.close(); await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
