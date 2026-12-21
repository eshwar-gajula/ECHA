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
import { Harness } from '../src/harness.js';
import { InferenceAdmission } from '../src/inference-admission.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

// Synthetic audio and a deterministic worker exercise the production review UI.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-voice-task-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Voice task fixture'), other = store.createProject('Other voice project');
  store.createConversation(project.id, 'Voice task conversation');
  let taskInference = 0, chatInference = 0;
  let releaseHeld: (() => void) | undefined;
  const registry = new ModelRegistry([{ id: 'local-fixture', kind: 'local', baseUrl: 'http://127.0.0.1:1/v1' }],
    (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/models')) return Response.json({ data: [{ id: 'local-fixture-model', capabilities: ['chat', 'tools'] }] });
      if (url.endsWith('/api/tags')) return Response.json({ models: [] });
      if (!url.endsWith('/chat/completions')) throw new Error('Unexpected provider request');
      const body = JSON.parse(String(init?.body)) as { stream?: boolean };
      if (body.stream) {
        chatInference++;
        return new Response('data: {"choices":[{"delta":{"content":"Chat remains responsive."}}]}\n\ndata: [DONE]\n\n',
          { headers: { 'content-type': 'text/event-stream' } });
      }
      taskInference++;
      if (taskInference === 1) {
        await new Promise<void>((resolve, reject) => {
          const abort = () => { init?.signal?.removeEventListener('abort', abort); reject(new Error('Cancelled fixture')); };
          releaseHeld = () => { init?.signal?.removeEventListener('abort', abort); resolve(); };
          if (init?.signal?.aborted) abort(); else init?.signal?.addEventListener('abort', abort, { once: true });
        });
      }
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
        name: 'task_recordCompletion', arguments: '{"evidence":"Synthetic local task observation"}'
      } }] } }] });
    }) as typeof fetch, { admission: new InferenceAdmission({ localConcurrency: 2, minimumFreeBytes: 0 }) });
  const harness = new Harness(store, registry);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'), harness);
  const api = app, attempts: { key: string | null; objective: unknown; status: number }[] = [], unexpected: string[] = [];
  const runResponses: { status: number; error?: string }[] = [];
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const url = new URL(request.url);
    if (request.method !== 'GET') {
      const taskPath = '/v1/projects/' + project.id + '/tasks';
      const allowed = url.pathname === taskPath || url.pathname === taskPath + '/run-next' ||
        /^\/v1\/projects\/[^/]+\/tasks\/[^/]+\/cancel-run$/u.test(url.pathname) ||
        url.pathname === '/v1/chat/stream' || /^\/v1\/projects\/[^/]+\/conversations\/[^/]+\/messages$/u.test(url.pathname);
      if (request.method !== 'POST' || !allowed || url.search) {
        unexpected.push(url.pathname); return new Response(null, { status: 403 });
      }
      if (url.pathname === taskPath + '/run-next') {
        const body = await request.clone().json() as Record<string, unknown>;
        assert.equal(body.reviewedVoiceRun, true);
        assert.equal(body.privacy, 'local-only');
        assert.equal(body.engine ?? 'native', 'native');
        assert.deepEqual(Object.keys(body).sort(), ['engine', 'model', 'privacy', 'providerId', 'reviewedVoiceRun', 'taskId']);
      }
      if (url.pathname !== taskPath) {
        const response = await api.fetch(request);
        if (url.pathname === taskPath + '/run-next') {
          const body = !response.ok ? await response.clone().json().catch(() => null) as { error?: string } | null : null;
          runResponses.push({ status: response.status, ...(body?.error ? { error: body.error } : {}) });
        }
        return response;
      }
      const body = await request.clone().json() as { objective?: unknown };
      const response = await api.fetch(request);
      attempts.push({ key: request.headers.get('idempotency-key'), objective: body.objective, status: response.status });
      // Simulate a lost acknowledgement after the real task has been saved.
      return attempts.length === 1 && response.ok ? Response.json({ error: 'ACK_UNAVAILABLE' }, { status: 503 }) : response;
    }
    return api.fetch(request);
  } });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:' + address.port;
  browser = await launchIsolatedBrowser(executable);
  let approvals = 0;
  page = await createPage(browser.client, origin + '/', undefined, request => {
    if (request.method !== 'POST' || typeof request.url !== 'string') return false;
    const url = new URL(request.url);
    if (url.origin !== origin || url.search) return false;
    if (url.pathname === '/v1/projects/' + project.id + '/tasks') {
      if (approvals >= 3) return false;
      approvals++; return true;
    }
    return url.pathname === '/v1/projects/' + project.id + '/tasks/run-next' ||
      url.pathname.startsWith('/v1/projects/' + project.id + '/tasks/') && url.pathname.endsWith('/cancel-run') ||
      url.pathname === '/v1/chat/stream' ||
      url.pathname.startsWith('/v1/projects/' + project.id + '/conversations/') && url.pathname.endsWith('/messages');
  });
  const client = browser.client, session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>('Boolean(' + expression + ')')) return; await delay(100); }
    const diagnostic = await read<string>('JSON.stringify({voice:document.querySelector(".push-to-talk-status")?.textContent,transcriptions:window.__voiceTaskFixture?.transcriptions,hasPanel:!!document.querySelector(".voice-task-panel")})');
    throw new Error('Timed out waiting for ' + label + ' ' + diagnostic);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>('(() => {const e=document.querySelector(' + JSON.stringify(selector) + ');if(!e || e.disabled)return false;e.click();return true;})()'), true);
  }
  async function button(label: string) {
    assert.equal(await read<boolean>('(() => {const e=[...document.querySelectorAll(".voice-task-panel button")].find(b=>b.textContent=== ' + JSON.stringify(label) + ');if(!e || e.disabled)return false;e.click();return true;})()'), true);
  }
  async function selectProject(id: string) {
    await until('[...document.querySelectorAll("#project-context-select option")].some(o=>o.value === ' + JSON.stringify(id) + ')', 'project option');
    await read('(() => {const e=document.querySelector("#project-context-select");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(e,' + JSON.stringify(id) + ');e.dispatchEvent(new Event("change",{bubbles:true}));})()');
    await until('document.querySelector("#project-context-select")?.value === ' + JSON.stringify(id), 'project selection');
  }
  await until('document.querySelector("#api-token")', 'unlock');
  await read('document.querySelector("#api-token").focus()'); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button'); await until('document.querySelector("#workspace-chat")', 'navigation');
  await selectProject(project.id); await click('#workspace-chat');
  await until('document.querySelector("[aria-label=\\"Start local push-to-talk\\"]:not(:disabled)")', 'voice control');
  await read('(() => { ' + [
    'const fixture = window.__voiceTaskFixture = { contexts: [], tracks: [], transcriptions: 0 };',
    'Object.defineProperty(window, "AudioWorkletNode", { configurable: true, value: undefined });',
    'Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: async constraints => {',
    'if (!constraints.audio || constraints.video) throw new Error("Unexpected capture");',
    'const context = new AudioContext(), oscillator = context.createOscillator(), gain = context.createGain();',
    'const destination = context.createMediaStreamDestination();',
    'gain.gain.value = 0.15; oscillator.frequency.value = 440;',
    'oscillator.connect(gain); gain.connect(destination); oscillator.start(); await context.resume();',
    'fixture.contexts.push(context); fixture.tracks.push(...destination.stream.getAudioTracks()); return destination.stream;',
    '} });',
    'const OriginalWorker = window.Worker;',
    'window.Worker = class extends EventTarget {',
    'constructor(url, options) { super(); if (options?.name !== "echa-local-whisper") return new OriginalWorker(url, options); this.closed = false; }',
    'postMessage(message) { if (message.type !== "transcribe") return; fixture.transcriptions++;',
    'queueMicrotask(() => { if (!this.closed) this.onmessage?.({data:{type:"result",requestId:message.requestId,text:"Review the build"}}); }); }',
    'terminate() { this.closed = true; }',
    '};'
  ].join(' ') + ' })()');
  await click('[aria-label="Start local push-to-talk"]');
  await until('document.querySelector("[aria-label=\\"Stop and transcribe voice message\\"]")', 'recording');
  await delay(900);
  await click('[aria-label="Stop and transcribe voice message"]');
  await until('document.querySelector(".voice-task-panel button")?.textContent.includes("Review transcript as a task")', 'review entry');
  assert.equal(await read('document.querySelector("#message-draft").value'), 'Review the build');
  assert.equal(store.listTasks(project.id).length, 0); assert.equal(approvals, 0);
  await button('Review transcript as a task');
  await until('document.querySelector(".voice-task-review textarea")', 'review form');
  await read('document.querySelector(".voice-task-review textarea").focus()');
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', modifiers: 2, windowsVirtualKeyCode: 65 }, session);
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', modifiers: 2, windowsVirtualKeyCode: 65 }, session);
  await client.send('Input.insertText', { text: 'Review the build and report failures' }, session);
  await button('Confirm and create task');
  await until('document.querySelector(".voice-task-review [role=alert]")', 'uncertain acknowledgement');
  assert.equal(store.listTasks(project.id).length, 1);
  await button('Confirm and create task');
  await until('document.querySelector(".voice-task-review [role=status]")?.textContent.includes("Task created")', 'confirmed retry');
  assert.equal(attempts.length, 2); assert.equal(approvals, 2);
  assert.ok(attempts[0]?.key); assert.equal(attempts[0]?.key, attempts[1]?.key);
  assert.deepEqual(attempts.map(a => a.objective), ['Review the build and report failures', 'Review the build and report failures']);
  assert.deepEqual(attempts.map(a => a.status), [201, 201]);
  assert.equal(store.listTasks(project.id).length, 1); assert.equal(store.listTasks(project.id)[0]?.state, 'queued');
  assert.equal(store.listTasks(other.id).length, 0); assert.deepEqual(unexpected, []);
  assert.equal(taskInference, 0, 'Task creation never starts inference');
  const firstTask = store.listTasks(project.id)[0]!;
  await button('Start with local model');
  await until('document.querySelector(".voice-task-review")?.textContent.includes("Local task is running")', 'running task');
  for (let i = 0; i < 30 && !taskInference && !runResponses.length; i++) await delay(100);
  assert.equal(taskInference, 1, 'Native harness reached the local provider; response ' + JSON.stringify(runResponses));
  assert.equal(store.getTask(project.id, firstTask.id)?.state, 'running');
  // Send a real chat message while the task's provider request is deliberately held.
  await read('document.querySelector("#message-draft").focus()');
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', modifiers: 2, windowsVirtualKeyCode: 65 }, session);
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', modifiers: 2, windowsVirtualKeyCode: 65 }, session);
  await client.send('Input.insertText', { text: 'Can we continue chatting?' }, session);
  await click('[aria-label="Send message"]');
  await until('document.querySelector(".message-list")?.textContent.includes("Chat remains responsive.") || [...document.querySelectorAll(".message")].some(e=>e.textContent.includes("Chat remains responsive."))', 'concurrent chat response');
  assert.equal(store.getTask(project.id, firstTask.id)?.state, 'running', 'Task still running during chat');
  await button('Cancel task run');
  await until('document.querySelector(".voice-task-review [role=status]")?.textContent.includes("Local task run returned")', 'cancelled run returned');
  assert.equal(store.getTask(project.id, firstTask.id)?.state, 'cancelled');
  await button('Close review');
  // A second explicit review confirms the native harness can reach verification.
  await click('[aria-label="Start local push-to-talk"]');
  await until('document.querySelector("[aria-label=\\"Stop and transcribe voice message\\"]")', 'second recording');
  await delay(900);
  await click('[aria-label="Stop and transcribe voice message"]');
  await until('document.querySelector(".voice-task-panel button")?.textContent.includes("Review transcript as a task")', 'second review entry');
  await button('Review transcript as a task');
  await button('Confirm and create task');
  await until('document.querySelector(".voice-task-review button")?.textContent && [...document.querySelectorAll(".voice-task-review button")].some(b=>b.textContent==="Start with local model" && !b.disabled)', 'second task queued');
  const secondTask = store.listTasks(project.id).find(task => task.id !== firstTask.id);
  assert.ok(secondTask); assert.equal(secondTask.state, 'queued');
  await button('Start with local model');
  await until('document.querySelector(".voice-task-review [role=status]")?.textContent.includes("Local task run returned")', 'successful run returned');
  assert.equal(store.getTask(project.id, secondTask.id)?.state, 'verifying', 'Independent verification remains required');
  assert.equal(await read('document.querySelector("#message-draft").value'), 'Review the build');
  await until('document.querySelector(".voice-task-review [role=status]")?.textContent.includes("verifying")', 'actual returned state');
  await button('Open created task');
  await until('document.activeElement?.id === "selected-task-title" && document.querySelector("#selected-task-title")?.textContent === "Review the build"', 'exact task detail focus');
  assert.equal(await read('document.querySelector("[data-task-id=\\"' + secondTask.id + '\\"]")?.getAttribute("aria-current")'), 'true');
  await click('#workspace-home');
  await until('document.querySelector("#project-context-select")', 'project selector');
  await selectProject(other.id);
  await until('!document.querySelector(".voice-task-panel")', 'scope cleanup');
  assert.equal(await read('window.__voiceTaskFixture.tracks.every(t=>t.readyState==="ended")'), true);
  await read('Promise.all(window.__voiceTaskFixture.contexts.map(c=>c.close()))');
  assert.equal(taskInference, 2); assert.equal(chatInference, 1); assert.deepEqual(unexpected, []);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, syntheticAudio: true,
    deterministicTranscript: true, explicitReview: true, createAttempts: attempts.length, sameIdempotencyKey: true,
    taskCount: 2, taskStates: ['cancelled', 'verifying'], concurrentChat: true, exactTaskNavigation: true, scopeCleanup: true, taskInference, chatInference,
    limitation: 'Synthetic audio, transcription and provider responses. Physical microphone, real speech recognition and model inference were not tested.' }));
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
    if (failure) console.warn('Isolated cleanup reported ' + errors.length + ' error(s).');
    else failure = new AggregateError(errors, 'Isolated cleanup failed');
  }
}
if (failure) throw failure;
