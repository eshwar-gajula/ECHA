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
import { Harness } from '../src/harness.js';
import { InferenceAdmission } from '../src/inference-admission.js';

// Production browser and gateway; upstream credentials, media and WebRTC are controlled fixtures.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const dir = await mkdtemp(join(tmpdir(), 'echa-realtime-ui-'));
const previousKey = process.env.ECHA_OPENAI_API_KEY, previousModel = process.env.ECHA_OPENAI_REALTIME_MODEL;
const previousTranscription = process.env.ECHA_OPENAI_REALTIME_TRANSCRIPTION_MODEL;
const realFetch = globalThis.fetch;
const fixtureKey = randomBytes(32).toString('hex'), fixtureCredential = 'ek_' + randomBytes(16).toString('hex');
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown, upstream = 0, sessions = 0, messageWrites = 0;
let taskInference = 0, releaseTask: (() => void) | undefined;
try {
  process.env.ECHA_OPENAI_API_KEY = fixtureKey; process.env.ECHA_OPENAI_REALTIME_MODEL = 'gpt-realtime-fixture';
  process.env.ECHA_OPENAI_REALTIME_TRANSCRIPTION_MODEL = 'gpt-transcribe';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(input), 'https://api.openai.com/v1/realtime/client_secrets');
    assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${fixtureKey}`);
    const body = JSON.parse(String(init?.body)) as { session: { audio: { input: { transcription: { model: string } } } } };
    assert.equal(body.session.audio.input.transcription.model, 'gpt-transcribe');
    upstream++; return Response.json({ value: fixtureCredential, expires_at: Math.floor(Date.now() / 1000) + 60 });
  }) as typeof fetch;
  store = new Store(join(dir, 'store.db'));
  const project = store.createProject('Cloud voice fixture'), other = store.createProject('Local voice fixture');
  const policy = store.getProjectPrivacyPolicy(project.id)!;
  assert.ok(store.setProjectPrivacyPolicy(project.id, policy.revision, 'cloud-assisted'));
  const otherPolicy = store.getProjectPrivacyPolicy(other.id)!;
  assert.ok(store.setProjectPrivacyPolicy(other.id, otherPolicy.revision, 'local-only'));
  store.createConversation(project.id, 'Voice fixture conversation');
  const token = randomBytes(32).toString('hex');
  const registry = new ModelRegistry([{ id: 'local-fixture', kind: 'local', baseUrl: 'http://127.0.0.1:1/v1' }],
    (async (input, init) => {
      const url = String(input);
      if (url.endsWith('/models')) return Response.json({ data: [{ id: 'local-fixture-model', capabilities: ['chat', 'tools'] }] });
      if (url.endsWith('/api/tags')) return Response.json({ models: [] });
      if (!url.endsWith('/chat/completions')) throw new Error('Unexpected local provider request');
      taskInference++;
      await new Promise<void>((resolve, reject) => {
        const abort = () => reject(new Error('Fixture cancelled'));
        releaseTask = () => { init?.signal?.removeEventListener('abort', abort); resolve(); };
        if (init?.signal?.aborted) abort(); else init?.signal?.addEventListener('abort', abort, { once: true });
      });
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
        name: 'task_recordCompletion', arguments: '{"evidence":"Controlled voice task evidence"}'
      } }] } }] });
    }) as typeof fetch, { admission: new InferenceAdmission({ localConcurrency: 2, minimumFreeBytes: 0 }) });
  app = createApi(store, token, registry, resolve(process.env.ECHA_SMOKE_WEB_DIR ?? 'web/dist'), new Harness(store, registry));
  globalThis.fetch = realFetch;
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => {
    const path = new URL(request.url).pathname;
    if (path.endsWith('/realtime/session')) sessions++;
    if (request.method === 'POST' && (path === '/v1/chat/stream' || /\/messages$/u.test(path))) messageWrites++;
    return api.fetch(request);
  } });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin + '/', undefined, request => typeof request.url === 'string' &&
    new URL(request.url).origin === origin);
  const client = browser.client, session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    const diagnostic = await read<string>("JSON.stringify({panel:document.querySelector('[aria-label=\\\"OpenAI cloud voice\\\"]')?.textContent,privacy:document.querySelector('[aria-label=\\\"Privacy mode\\\"]')?.textContent,summaries:[...document.querySelectorAll('summary')].map(x=>x.textContent)})");
    throw new Error(`Timed out waiting for ${label} ${diagnostic}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return false;e.click();return true})()`), true, selector);
  }
  async function button(label: string) {
    assert.equal(await read<boolean>(`(() => {const e=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(label)});if(!e||e.disabled)return false;e.click();return true})()`), true, label);
  }
  async function selectProject(id: string) {
    await until(`[...document.querySelectorAll('#project-context-select option')].some(o=>o.value===${JSON.stringify(id)})`, 'project option');
    await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await until(`document.querySelector('#project-context-select')?.value===${JSON.stringify(id)}`, 'project selected');
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session); await click('.unlock-card button');
  await until("document.querySelector('#project-context-select')", 'project selector');
  await selectProject(project.id); await click('#workspace-chat');
  await until("document.querySelector('#message-draft')", 'chat');
  assert.equal(await read<boolean>("[...document.querySelectorAll('summary')].some(e=>e.textContent==='OpenAI live cloud voice')"), false);
  await button('Cloud assisted'); await button('Allow cloud processing');
  await until("[...document.querySelectorAll('summary')].some(e=>e.textContent==='OpenAI live cloud voice')", 'cloud voice panel');
  await read(`([...document.querySelectorAll('summary')].find(e=>e.textContent==='OpenAI live cloud voice')).click()`);
  await until("document.querySelector('[aria-label=\"OpenAI cloud voice\"] input[type=checkbox]')", 'availability');
  assert.equal(sessions, 0); assert.equal(upstream, 0);
  await read(`(() => {
    const f=window.__realtimeFixture={microphones:0,enumerations:0,signals:0,stops:0,closes:0,sent:[],tracks:[],channels:[],constraints:[],failure:null,deviceIds:['desk','headset']};
    Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{configurable:true,value:async()=>{
      f.enumerations++;return f.deviceIds.map(id=>({kind:'audioinput',deviceId:id,label:id==='desk'?'Desk microphone':'Headset microphone'}));
    }});
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async c=>{
      if(f.failure) throw new DOMException('Private device details',f.failure);
      if(!c.audio||c.video) throw Error('Unexpected capture'); f.microphones++; f.constraints.push(c);
      const track={kind:'audio',enabled:true,onended:null,stop(){f.stops++}};f.tracks.push(track);
      return {getTracks:()=>[track],getAudioTracks:()=>[track]};
    }});
    window.RTCPeerConnection=class {
      connectionState='new'; ontrack=null; onconnectionstatechange=null;
      addTrack(){} createDataChannel(){const c={readyState:'open',onopen:null,onmessage:null,onclose:null,send(x){f.sent.push(JSON.parse(x).type)},close(){}};f.channels.push(c);return c;}
      async createOffer(){return {type:'offer',sdp:'v=0\\r\\n'}} async setLocalDescription(){};
      async setRemoteDescription(){queueMicrotask(()=>f.channels.at(-1).onopen?.())} close(){f.closes++}
    };
    const original=window.fetch.bind(window);
    window.fetch=async (url,opts)=>{if(String(url)==='https://api.openai.com/v1/realtime/calls'){
      if(new Headers(opts.headers).get('authorization')!==${JSON.stringify('Bearer ' + fixtureCredential)})throw Error('Unexpected credential');
      f.signals++;return new Response('v=0\\r\\n',{headers:{'content-type':'application/sdp'}});
    }return original(url,opts)};
  })()`);
  assert.equal(await read<boolean>("[...document.querySelectorAll('button')].find(e=>e.textContent==='Start cloud voice').disabled"), true);
  assert.equal(await read<number>('window.__realtimeFixture.microphones'), 0);
  assert.equal(await read<number>('window.__realtimeFixture.enumerations'), 0, 'Device enumeration is explicit');
  await read(`document.querySelector('.realtime-microphone-settings > summary').click()`);
  await until("document.querySelector('.realtime-microphone-settings select option[value=\"device:desk\"]')", 'microphone options');
  assert.equal(await read<number>('window.__realtimeFixture.microphones'), 0, 'Enumeration does not capture audio');
  await read(`(() => {const e=document.querySelector('.realtime-microphone-settings select');e.focus();
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'device:desk');e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('[aria-label="OpenAI cloud voice"] input[type=checkbox]:nth-of-type(1)');
  assert.equal(await read<boolean>("[...document.querySelectorAll('button')].find(e=>e.textContent==='Start cloud voice').disabled"), true, 'Separate transcription consent required');
  assert.equal(await read<number>('window.__realtimeFixture.microphones'), 0);
  await read(`document.querySelectorAll('[aria-label="OpenAI cloud voice"] input[type=checkbox]')[1].click()`);
  await read(`window.__realtimeFixture.failure='NotAllowedError'`);
  await button('Start cloud voice');
  await until("document.querySelector('[aria-label=\"OpenAI cloud voice\"] [role=alert]')?.textContent.includes('Microphone access was denied')", 'microphone denial guidance');
  assert.equal(sessions, 0, 'Denied capture does not request a cloud credential');
  assert.equal(await read<number>("document.querySelectorAll('[aria-label=\"OpenAI cloud voice\"] input:checked').length"), 0);
  await read(`window.__realtimeFixture.failure=null;document.querySelectorAll('[aria-label="OpenAI cloud voice"] input[type=checkbox]').forEach(e=>e.click())`);
  await button('Start cloud voice');
  await until("document.querySelector('[aria-label=\"OpenAI cloud voice\"] [role=status]')?.textContent.includes('Listening')", 'listening');
  assert.equal(sessions, 1); assert.equal(upstream, 1);
  assert.deepEqual(await read('window.__realtimeFixture.constraints[0]'), { audio: { deviceId: { exact: 'desk' } }, video: false });
  await click('[aria-label="Start local push-to-talk"]');
  await until("document.body.textContent.includes('Another voice capture is active')", 'exclusive cloud capture ownership');
  assert.equal(await read<number>('window.__realtimeFixture.microphones'), 1, 'Local capture must not open while cloud owns the microphone');
  await read(`(() => {const c=window.__realtimeFixture.channels[0];
    for(const event of [
      {type:'conversation.item.added',item:{id:'user_1'},previous_item_id:null},
      {type:'conversation.item.added',item:{id:'assistant_1'},previous_item_id:'user_1'},
      {type:'response.output_audio_transcript.done',item_id:'assistant_1',content_index:0,transcript:'Fixture response'},
      {type:'conversation.item.input_audio_transcription.completed',item_id:'user_1',content_index:0,transcript:'Review this voice note'},
      {type:'conversation.item.input_audio_transcription.completed',item_id:'user_1',content_index:0,transcript:'Duplicate'}
    ]) c.onmessage({data:JSON.stringify(event)});
  })()`);
  await until("document.querySelector('[aria-label=\"Live voice transcript\"]')?.textContent.includes('Review this voice note')", 'completed transcript');
  assert.deepEqual(await read("[...document.querySelectorAll('[aria-label=\"Live voice transcript\"] li strong')].map(e=>e.textContent)"), ['You', 'OpenAI']);
  assert.equal(await read<string>("document.querySelector('#message-draft').value"), '');
  await button('Review as a task');
  await until("document.querySelector('.voice-task-review textarea')?.value==='Review this voice note'", 'review task draft');
  assert.equal(await read<boolean>("document.activeElement===document.querySelector('.voice-task-review textarea')"), true);
  assert.equal(store.listTasks(project.id).length, 0, 'Review alone does not create a task');
  await button('Confirm and create task');
  await until("document.querySelector('.voice-task-review [role=status]')?.textContent.includes('Task created')", 'task created');
  const tasks = store.listTasks(project.id);
  assert.equal(tasks.length, 1); assert.equal(tasks[0]?.objective, 'Review this voice note'); assert.equal(tasks[0]?.state, 'queued');
  await until("[...document.querySelectorAll('.voice-task-review button')].some(e=>e.textContent==='Start with local model'&&!e.disabled)", 'local task start available');
  await button('Start with local model');
  for (let i = 0; i < 200 && !releaseTask; i++) await delay(100);
  assert.ok(releaseTask, 'The local task reached the controlled provider');
  assert.equal(taskInference, 1);
  await read(`window.__realtimeFixture.channels[0].onmessage({data:JSON.stringify({type:'conversation.item.input_audio_transcription.completed',item_id:'user_followup',content_index:0,transcript:'Conversation continues'})})`);
  await until("document.querySelector('[aria-label=\"Live voice transcript\"]')?.textContent.includes('Conversation continues')", 'voice remains responsive during task');
  releaseTask();
  await until("document.querySelector('.voice-task-review [role=status]')?.textContent.includes('verifying')", 'local task verification');
  assert.equal(store.getTask(project.id, tasks[0]!.id)?.state, 'verifying');
  assert.equal(await read<boolean>("document.querySelector('[aria-label=\"OpenAI cloud voice\"] [role=status]')?.textContent.includes('Listening')"), true);
  await button('Close review');
  await button('Add to message draft');
  await until("document.querySelector('#message-draft')?.value==='Review this voice note'", 'explicit draft insertion');
  assert.equal(messageWrites, 0, 'Transcript must not be sent automatically');
  await button('Mute microphone'); assert.equal(await read<boolean>('window.__realtimeFixture.tracks[0].enabled'), false);
  await button('Unmute microphone'); assert.equal(await read<boolean>('window.__realtimeFixture.tracks[0].enabled'), true);
  await read(`window.__realtimeFixture.channels[0].onmessage({data:JSON.stringify({type:'input_audio_buffer.speech_started',item_id:'item_fixture'})});
    window.__realtimeFixture.channels[0].onmessage({data:JSON.stringify({type:'input_audio_buffer.speech_stopped',item_id:'item_fixture'})});
    window.__realtimeFixture.channels[0].onmessage({data:JSON.stringify({type:'response.created',response:{id:'resp_fixture'}})});
    window.__realtimeFixture.channels[0].onmessage({data:JSON.stringify({type:'output_audio_buffer.started',response_id:'resp_fixture'})})`);
  await until(` /Last measured speech stop to playback · \\d+ ms/.test(document.querySelector('[aria-label="OpenAI cloud voice"]').textContent)`, 'speech turn timing');
  await until("document.querySelector('[aria-label=\"OpenAI cloud voice\"] [role=status]')?.textContent.includes('responding')", 'speaking');
  await read(`([...document.querySelectorAll('summary')].find(e=>e.textContent==='Voice timing')).click()`);
  assert.equal(await read<boolean>(`/Request to listening · \\d+ ms/.test(document.querySelector('[aria-label="OpenAI cloud voice"]').textContent)`), true);
  assert.equal(await read<boolean>(`/Request to first playback event · \\d+ ms/.test(document.querySelector('[aria-label="OpenAI cloud voice"]').textContent)`), true);
  assert.equal(await read<boolean>(`document.querySelector('[aria-label="OpenAI cloud voice"]').textContent.includes('Interrupt to playback acknowledgment · Not measured')`), true);
  await button('Interrupt response');
  assert.deepEqual(await read('window.__realtimeFixture.sent'), ['response.cancel', 'output_audio_buffer.clear']);
  await read(`window.__realtimeFixture.channels[0].onmessage({data:JSON.stringify({type:'output_audio_buffer.cleared',response_id:'resp_fixture'})})`);
  await until(` /Interrupt to playback acknowledgment · \\d+ ms/.test(document.querySelector('[aria-label="OpenAI cloud voice"]').textContent)`, 'interrupt acknowledgment timing');
  await button('Stop cloud voice');
  await until("!document.querySelector('[aria-label=\"Live voice transcript\"]')", 'transcript cleared on stop');
  assert.equal(await read<number>("document.querySelectorAll('[aria-label=\"OpenAI cloud voice\"] input:checked').length"), 0, 'Consent resets');
  assert.equal(await read<number>('window.__realtimeFixture.stops'), 1);
  assert.equal(await read<number>('window.__realtimeFixture.closes'), 1);
  await read(`document.querySelectorAll('[aria-label="OpenAI cloud voice"] input[type=checkbox]').forEach(e=>e.click())`); await button('Start cloud voice');
  await until("document.querySelector('[aria-label=\"OpenAI cloud voice\"] [role=status]')?.textContent.includes('Listening')", 'second session');
  await read(`window.__realtimeFixture.channels[1].onmessage({data:JSON.stringify({type:'conversation.item.input_audio_transcription.completed',item_id:'user_2',content_index:0,transcript:'Temporary only'})})`);
  await until("document.querySelector('[aria-label=\"Live voice transcript\"]')?.textContent.includes('Temporary only')", 'second transcript');
  await read(`window.__realtimeFixture.deviceIds=['headset'];navigator.mediaDevices.dispatchEvent(new Event('devicechange'))`);
  await until("document.querySelector('[aria-label=\"OpenAI cloud voice\"] [role=alert]')?.textContent.includes('microphone selection changed')", 'device removal revokes session');
  assert.equal(await read<number>('window.__realtimeFixture.stops'), 2);
  assert.equal(await read<number>('window.__realtimeFixture.closes'), 2);
  assert.equal(await read<number>("document.querySelectorAll('[aria-label=\"OpenAI cloud voice\"] input:checked').length"), 0);
  assert.equal(await read<boolean>("!!document.querySelector('[aria-label=\"Live voice transcript\"]')"), false);
  assert.equal(await read<boolean>("[...document.querySelectorAll('button')].find(e=>e.textContent==='Start cloud voice').disabled"), true);
  await read(`(() => {const e=document.querySelector('.realtime-microphone-settings select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'device:headset');e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await read(`document.querySelectorAll('[aria-label="OpenAI cloud voice"] input[type=checkbox]').forEach(e=>e.click())`); await button('Start cloud voice');
  await until("document.querySelector('[aria-label=\"OpenAI cloud voice\"] [role=status]')?.textContent.includes('Listening')", 'third session');
  assert.deepEqual(await read('window.__realtimeFixture.constraints[2]'), { audio: { deviceId: { exact: 'headset' } }, video: false });
  await click('#workspace-home'); await selectProject(other.id); await click('#workspace-chat');
  await until("document.querySelector('#message-draft')", 'other project chat');
  assert.equal(await read<boolean>("!!document.querySelector('[aria-label=\"Live voice transcript\"]')"), false);
  assert.equal(messageWrites, 0);
  assert.equal(await read<number>('window.__realtimeFixture.stops'), 3);
  assert.equal(await read<number>('window.__realtimeFixture.closes'), 3);
  assert.equal(await read<number>('window.__realtimeFixture.signals'), 3);
  await until("[...document.querySelectorAll('summary')].some(e=>e.textContent==='OpenAI live cloud voice')", 'other project voice panel');
  await read(`([...document.querySelectorAll('summary')].find(e=>e.textContent==='OpenAI live cloud voice')).click()`);
  await until("document.querySelector('[aria-label=\"OpenAI cloud voice\"]')?.textContent.includes('Cloud-assisted project privacy is required')", 'server privacy gate');
  assert.equal(await read<boolean>("!!document.querySelector('[aria-label=\"OpenAI cloud voice\"] input[type=checkbox]')"), false);
  const denied = await realFetch(`${origin}/v1/projects/${other.id}/realtime/session`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
  assert.equal(denied.status, 403);
  assert.equal(sessions, 4, 'Three consented sessions and one denied local-only request'); assert.equal(upstream, 3);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realGatewayAndSQLite: true,
    privacyGate: true, explicitConsent: true, separateTranscriptionConsent: true, completedTranscript: true, taskReview: true, concurrentLocalTask: true, explicitDraft: true, noAutoSend: true, transcriptCleanup: true,
    mute: true, interrupt: true, exclusiveCapture: true, browserEventTiming: true, stop: true, projectCleanup: true, explicitDeviceSelection: true, deviceRevocation: true, queuedTaskWhileListening: true,
    sessions, upstream, limitation: 'Controlled WebRTC, microphone and upstream fixtures. No real cloud or physical audio.' }));
} catch (error) { failure = error; }
finally {
  releaseTask?.();
  globalThis.fetch = realFetch;
  if (previousKey === undefined) delete process.env.ECHA_OPENAI_API_KEY; else process.env.ECHA_OPENAI_API_KEY = previousKey;
  if (previousModel === undefined) delete process.env.ECHA_OPENAI_REALTIME_MODEL; else process.env.ECHA_OPENAI_REALTIME_MODEL = previousModel;
  if (previousTranscription === undefined) delete process.env.ECHA_OPENAI_REALTIME_TRANSCRIPTION_MODEL; else process.env.ECHA_OPENAI_REALTIME_TRANSCRIPTION_MODEL = previousTranscription;
  const errors: unknown[] = [];
  try { page?.close(); } catch (e) { errors.push(e); }
  try { await browser?.close(); } catch (e) { errors.push(e); }
  try { await app?.dispose(); } catch (e) { errors.push(e); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, fail) => s.close(e => e ? fail(e) : ok())); } catch (e) { errors.push(e); }
  try { store?.close(); } catch (e) { errors.push(e); }
  try { await rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (e) { errors.push(e); }
  if (!failure && errors.length) failure = new AggregateError(errors, 'Cleanup failed');
}
if (failure) throw failure;
