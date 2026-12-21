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

// Synthetic audio graph and protocol worker exercise the production UI without a physical microphone or model.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-wake-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Wake smoke fixture'); store.createConversation(project.id, 'Wake fixture');
  let inferenceRequests = 0;
  const registry = new ModelRegistry([{ id: 'local-fixture', kind: 'local', baseUrl: 'http://127.0.0.1:1/v1' }],
    (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/models')) return Response.json({ data: [{ id: 'catalog-only', capabilities: ['chat'] }] });
      if (url.endsWith('/api/tags')) return Response.json({ models: [] });
      inferenceRequests++; throw new Error('Inference disabled in smoke');
    }) as typeof fetch);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'));
  const api = app; server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 250; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const el=document.querySelector(${JSON.stringify(selector)}); if(!el || el.disabled)return false; el.click();return true})()`), true);
  }
  async function wakeButton(label: string) {
    const response = await client.send('Runtime.evaluate', { userGesture: true, returnByValue: true,
      expression: `(() => {const el=[...document.querySelectorAll('[aria-label="Wake phrase listening"] button')].find(x=>x.textContent===${JSON.stringify(label)});if(!el||el.disabled)return false;el.click();return true})()` }, session);
    assert.equal((response.result as { value?: boolean } | undefined)?.value, true);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("document.querySelector('#workspace-chat')", 'navigation'); await click('#workspace-chat');
  await until("document.querySelector('[aria-label=\"Wake phrase listening\"]')", 'wake panel');
  // Install fixtures before the first explicit listening action. The worklet uses a real
  // silent GainNode for graph connections and sends deterministic PCM messages on demand.
  await read(`(() => {
    const fixture=window.__wakeFixture={calls:0,tracks:[],contexts:[],ports:[],workers:[],requests:0};
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async constraints=>{
      if(!constraints.audio||constraints.video)throw Error('Unexpected capture');
      fixture.calls++;const ctx=new AudioContext(),dest=ctx.createMediaStreamDestination();
      fixture.contexts.push(ctx);fixture.tracks.push(dest.stream.getAudioTracks()[0]);return dest.stream;
    }});
    window.Worker=class {
      constructor(url,options){
        if(options?.name!=='echa-local-whisper') throw Error('Unexpected worker');
        // A minimal worker protocol stand-in, with no model or network calls.
        const self=this;
        fixture.workers.push(this);
        this.terminate=()=>{fixture.terminated=(fixture.terminated||0)+1};
        this.postMessage=message=>{
          if(message.type==='transcribe') {fixture.requests++;queueMicrotask(()=>self.onmessage?.({data:{type:'result',requestId:message.requestId,text:'Hey ECHA'}}));}
        };
      }
    };
    window.AudioWorkletNode=class {
      constructor(ctx){const node=ctx.createGain();const port={onmessage:null,postMessage(){}};node.port=port;fixture.ports.push(port);return node;}
    };
    fixture.emit=()=>{const port=fixture.ports.at(-1), samples=new Float32Array(16000);samples.fill(.1);port.onmessage({data:{type:'speech-segment',samples:samples.buffer,sampleRate:16000,durationMs:1000}})};
  })()`);
  assert.equal(await read('window.__wakeFixture.calls'), 0);
  await read("[...document.querySelectorAll('details')].find(x=>x.querySelector('summary')?.textContent==='Wake phrase settings').open=true");
  await until("[...document.querySelectorAll('[aria-label=\"Wake phrase listening\"] button')].some(x=>!x.disabled)", 'enabled wake control');
  assert.equal(await read('window.__wakeFixture.calls'), 0);
  await wakeButton('Listen for wake phrase');
  await until("document.querySelector('[aria-label=\"Wake phrase listening\"] [role=status]')?.textContent.includes('Listening locally') && window.__wakeFixture.ports.length", 'local listening');
  await read('window.__wakeFixture.emit()');
  await until("document.querySelector('[aria-label=\"Wake phrase listening\"] [role=status]')?.textContent.includes('Wake phrase detected')", 'wake detection');
  assert.equal(await read('window.__wakeFixture.tracks.every(t=>t.readyState===\'ended\')'), true);
  assert.equal(await read('window.__wakeFixture.requests'), 1);
  await wakeButton('Listen for wake phrase');
  await until("document.querySelector('[aria-label=\"Wake phrase listening\"] [role=status]')?.textContent.includes('Listening locally')", 'second listening');
  await read("[...document.querySelectorAll('details')].find(x=>x.querySelector('summary')?.textContent==='Wake phrase settings').open=false");
  await until("document.querySelector('[aria-label=\"Wake phrase listening\"] [role=status]')?.textContent.includes('Microphone off')", 'closed settings stop');
  assert.equal(await read('window.__wakeFixture.tracks.every(t=>t.readyState===\'ended\')'), true);
  assert.equal(await read("document.querySelector('#message-draft').value"), '');
  await read('Promise.all(window.__wakeFixture.contexts.map(c=>c.close()))');
  assert.equal(inferenceRequests, 0);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, defaultOff: true,
    syntheticWakeDetected: true, closingSettingsStopsCapture: true, inferenceRequests,
    limitation: 'Synthetic capture and worker protocol only. Physical microphone and real Whisper recognition are unverified.' }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
