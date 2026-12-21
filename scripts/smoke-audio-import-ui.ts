import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-audio-import-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  const source = join(directory, 'synthetic.wav'), invalid = join(directory, 'invalid.wav');
  const captionsImport = join(directory, 'edited.vtt'), invalidCaptions = join(directory, 'invalid.vtt');
  const transcriptImport = join(directory, 'review.txt'), invalidTranscript = join(directory, 'bad.txt');
  await writeFile(transcriptImport, 'Imported reviewed text'); await writeFile(invalidTranscript, Buffer.from([0xc3, 0x28]));
  await writeFile(captionsImport, 'WEBVTT\n\n1\n00:00:00.100 --> 00:00:00.400\nImported caption\n');
  await writeFile(invalidCaptions, 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nToo long\n');
  const rate = 16_000, frames = rate, wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) wav.writeInt16LE(Math.round(3000 * Math.sin(i * 2 * Math.PI * 440 / rate)), 44 + i * 2);
  await writeFile(source, wav); await writeFile(invalid, 'not a valid WAV file'.padEnd(48, ' '));
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Audio import fixture'), other = store.createProject('Other audio fixture');
  store.createConversation(project.id, 'Audio import conversation');
  const registry = new ModelRegistry([{ id: 'local-fixture', kind: 'local', baseUrl: 'http://127.0.0.1:1/v1' }],
    (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/models')) return Response.json({ data: [{ id: 'catalog-only', capabilities: ['chat'] }] });
      if (url.endsWith('/api/tags')) return Response.json({ models: [] });
      throw new Error('Provider inference disabled');
    }) as typeof fetch);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'));
  const api = app, mutations: string[] = [];
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => {
    if (request.method !== 'GET') { mutations.push(new URL(request.url).pathname); return new Response(null, { status: 403 }); }
    return api.fetch(request);
  } });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:' + address.port;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin + '/');
  const client = browser.client, session = page.sessionId;
  const downloads = join(directory, 'downloads'); await mkdir(downloads);
  let downloadedName = '';
  const unsubscribe = client.onEvent(event => {
    if (event.method === 'Browser.downloadWillBegin') downloadedName = String(event.params?.suggestedFilename ?? '');
  });
  await client.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: true });
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>('Boolean(' + expression + ')')) return; await delay(100); }
    throw new Error('Timed out waiting for ' + label);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>('(() => {const e=document.querySelector(' + JSON.stringify(selector) + ');if(!e || e.disabled)return false;e.click();return true;})()'), true);
  }
  async function button(label: string) {
    await until('[...document.querySelectorAll(".audio-transcription-import button")].some(b=>b.textContent===' + JSON.stringify(label) + ' && !b.disabled)', 'enabled ' + label);
    assert.equal(await read<boolean>('(() => {const e=[...document.querySelectorAll(".audio-transcription-import button")].find(b=>b.textContent=== ' + JSON.stringify(label) + ');if(!e || e.disabled)return false;e.click();return true;})()'), true);
  }
  async function selectProject(id: string) {
    await read('(() => {const e=document.querySelector("#project-context-select");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(e,' + JSON.stringify(id) + ');e.dispatchEvent(new Event("change",{bubbles:true}));})()');
    await until('document.querySelector("#project-context-select")?.value === ' + JSON.stringify(id), 'project selection');
  }
  async function setFile(path: string) {
    const doc = await client.send('DOM.getDocument', {}, session);
    const input = await client.send('DOM.querySelector', { nodeId: (doc.root as { nodeId: number }).nodeId, selector: '.audio-transcription-import input[type=file]' }, session);
    assert.ok(input.nodeId);
    await client.send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [path] }, session);
  }
  await until('document.querySelector("#api-token")', 'unlock');
  await read('document.querySelector("#api-token").focus()'); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button'); await until('document.querySelector("#workspace-chat")', 'navigation');
  await selectProject(project.id); await click('#workspace-chat');
  await until('[...document.querySelectorAll("summary")].some(e=>e.textContent.trim()==="Transcribe a local audio file")', 'audio import disclosure');
  await read('[...document.querySelectorAll("summary")].find(e=>e.textContent.trim()==="Transcribe a local audio file").closest("details").open=true');
  await until('document.querySelector(".audio-transcription-import")', 'audio import');
  await read('(() => { const f=window.__audioFixture={calls:0,workers:[],hold:false};const Original=window.Worker;window.Worker=class extends EventTarget {constructor(url,options){super();if(options?.name!=="echa-local-whisper")return new Original(url,options);this.closed=false;f.workers.push(this);}postMessage(m){if(m.type!=="transcribe")return;f.calls++;f.sampleRate=m.sampleRate;f.sampleCount=m.samples.byteLength/4;f.timestamps=m.timestamps;if(!f.hold)queueMicrotask(()=>{if(!this.closed)this.onmessage?.({data:{type:"result",requestId:m.requestId,text:"Review the audio",...(m.timestamps?{captions:[{text:"Review the audio",timestamp:[0,0.5]}]}:{})}})});}terminate(){this.closed=true;}};})()');
  await setFile(invalid);
  await until('document.querySelector(".audio-transcription-import [role=alert]") || document.querySelector(".audio-transcription-import")?.textContent.includes("invalid.wav")', 'invalid file selected or rejected');
  // The browser can reject the invalid preview asynchronously while this test runs.
  await read(`(() => {const consent=document.querySelector('[data-audio-consent]');
    if (consent && !consent.disabled) consent.click();})()`);
  if (await read('!document.querySelector(".audio-import-actions button")?.disabled')) {
    await read(`(() => {const b=document.querySelector('.audio-import-actions button'); if (b && !b.disabled) b.click();})()`);
  }
  await until('document.querySelector(".audio-transcription-import [role=alert]")', 'invalid WAV');
  assert.equal(await read('window.__audioFixture.calls'), 0);
  if (await read('Boolean([...document.querySelectorAll(".audio-import-actions button")].find(b=>b.textContent==="Clear audio and transcript"))'))
    await button('Clear audio and transcript');
  await setFile(source);
  await until('document.querySelector(".audio-transcription-import")?.textContent.includes("synthetic.wav")', 'file selection');
  assert.equal(await read('document.querySelector(".audio-transcription-import button").disabled'), true);
  assert.equal(await read('window.__audioFixture.calls'), 0);
  await click('[data-audio-consent]');
  await click('[data-audio-range]');
  assert.equal(await read('document.querySelector("[data-audio-consent]").checked'), false, 'Changing interval requires fresh consent');
  await read(`(() => {const set=(e,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,v);
    e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));};
    const fields=document.querySelectorAll('.audio-import-range input');set(fields[0],'0.25');set(fields[1],'0.5');})()`);
  await button('Preview selected interval');
  await until('document.querySelector("audio[aria-label=\\"Selected WAV interval preview\\"]")?.readyState >= 1', 'interval preview metadata');
  assert.equal(await read('document.querySelector("audio[aria-label=\\"Selected WAV interval preview\\"]").duration'), .5);
  await read(`(() => {const position=document.querySelector('.audio-interval-seek input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(position,'0.25');
    position.dispatchEvent(new Event('input',{bubbles:true}));position.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await button('Go to position');
  await until('Math.abs(document.querySelector("audio[aria-label=\\"Selected WAV interval preview\\"]").currentTime - .25) < .02', 'precise seek');
  await button('Back 5 seconds');
  await until('document.querySelector("audio[aria-label=\\"Selected WAV interval preview\\"]").currentTime < .02', 'clamped backward seek');
  await button('Forward 5 seconds');
  await until('Math.abs(document.querySelector("audio[aria-label=\\"Selected WAV interval preview\\"]").currentTime - .5) < .02', 'clamped forward seek');
  assert.equal(await read('window.__audioFixture.calls'), 0, 'Preview does not start transcription');
  assert.equal(await read('document.querySelector("[data-audio-consent]").checked'), false);
  assert.equal(downloadedName, '', 'Preview does not download automatically');
  await click('.audio-interval-download');
  for (let i = 0; i < 200 && !downloadedName; i++) await delay(100);
  assert.equal(downloadedName, 'echa-audio-interval.wav');
  const downloadedPath = join(downloads, downloadedName);
  for (let i = 0; i < 200 && !(await stat(downloadedPath).catch(() => null)); i++) await delay(100);
  const clip = await readFile(downloadedPath);
  assert.equal(clip.toString('ascii', 0, 4), 'RIFF'); assert.equal(clip.readUInt32LE(24), rate);
  assert.equal(clip.readUInt32LE(40), rate); assert.equal(clip.length, 44 + rate);
  assert.deepEqual(clip.subarray(44), wav.subarray(44 + rate / 2, 44 + rate * 1.5));
  await read(`(() => {const e=document.querySelector('.audio-import-range input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'0.2');
    e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until('!document.querySelector("audio[aria-label=\\"Selected WAV interval preview\\"]")', 'stale interval removed');
  assert.equal(await read('!!document.querySelector(".audio-interval-download")'), false, 'Changing range removes old download');
  assert.equal(await read('!!document.querySelector(".audio-interval-seek")'), false, 'Changing range removes navigation');
  await read(`(() => {const e=document.querySelector('.audio-import-range input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'0.25');
    e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('[data-audio-captions]');
  assert.equal(await read('document.querySelector("[data-audio-consent]").checked'), false);
  await click('[data-audio-consent]'); await button('Transcribe locally');
  await until('document.querySelector(".audio-import-review textarea")', 'review');
  assert.equal(await read('window.__audioFixture.sampleRate'), 16_000);
  assert.equal(await read('window.__audioFixture.sampleCount'), 8_000, 'Only the selected half second reaches the worker');
  assert.equal(await read('window.__audioFixture.timestamps'), true);
  await read('document.querySelector(".audio-import-review textarea").focus()');
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', modifiers: 2, windowsVirtualKeyCode: 65 }, session);
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', modifiers: 2, windowsVirtualKeyCode: 65 }, session);
  await client.send('Input.insertText', { text: 'Reviewed audio text' }, session);
  async function setTranscriptFile(path: string) {
    const doc = await client.send('DOM.getDocument', {}, session);
    const input = await client.send('DOM.querySelector', { nodeId: (doc.root as { nodeId: number }).nodeId, selector: '.audio-import-review input[type=file]' }, session);
    assert.ok(input.nodeId); await client.send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [path] }, session);
  }
  await setTranscriptFile(invalidTranscript);
  await until("document.querySelector('.audio-import-review [role=alert]')?.textContent.includes('valid UTF-8')", 'invalid transcript import');
  assert.equal(await read("document.querySelector('.audio-import-review textarea').value"), 'Reviewed audio text');
  await setTranscriptFile(transcriptImport);
  await until("document.querySelector('.audio-import-review textarea')?.value === 'Imported reviewed text'", 'valid transcript import');
  await read(`(() => {const e=document.querySelector('.audio-import-review textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'Reviewed audio text');
    e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  downloadedName = '';
  await button('Download reviewed transcript (TXT)');
  for (let i = 0; i < 200 && !downloadedName; i++) await delay(100);
  assert.equal(downloadedName, 'echa-reviewed-transcript.txt');
  const transcriptPath = join(downloads, downloadedName);
  for (let i = 0; i < 200 && !(await stat(transcriptPath).catch(() => null)); i++) await delay(100);
  assert.equal(await readFile(transcriptPath, 'utf8'), 'Reviewed audio text');
  downloadedName = '';
  await button('Download original captions (VTT)');
  for (let i = 0; i < 200 && !downloadedName; i++) await delay(100);
  assert.equal(downloadedName, 'echa-audio-captions.vtt');
  const captionsPath = join(downloads, downloadedName);
  for (let i = 0; i < 200 && !(await stat(captionsPath).catch(() => null)); i++) await delay(100);
  assert.equal(await readFile(captionsPath, 'utf8'), 'WEBVTT\n\n1\n00:00:00.000 --> 00:00:00.500\nReview the audio\n');
  await read("document.querySelector('.speech-caption-editor summary').click()");
  await until("document.querySelector('.speech-caption-editor audio')?.readyState >= 1", 'caption source metadata');
  // Synthetic WAV playback is muted so the smoke never emits audible sound.
  await read("document.querySelector('.speech-caption-editor audio').muted=true");
  await button('Play caption 1');
  await until("document.querySelector('.speech-caption-editor [role=status]')?.textContent.includes('Caption playback finished')", 'caption audition ends');
  assert.equal(await read("document.querySelector('.speech-caption-editor audio').paused"), true);
  assert.ok(await read("document.querySelector('.speech-caption-editor audio').currentTime >= 0.75 && document.querySelector('.speech-caption-editor audio').currentTime < 0.9"), 'Audition uses selected source offset and cue end');
  await read(`(() => {const text=document.querySelector('.speech-caption-cues textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(text,'Corrected caption');
    text.dispatchEvent(new Event('input',{bubbles:true}));text.dispatchEvent(new Event('change',{bubbles:true}));
    const end=document.querySelectorAll('.speech-caption-cues input')[1];
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(end,'0.75');
    end.dispatchEvent(new Event('input',{bubbles:true}));end.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until("document.querySelector('.speech-caption-editor [role=alert]')", 'invalid caption time');
  assert.equal(await read("[...document.querySelectorAll('.speech-caption-editor button')].find(e=>e.textContent==='Download edited captions (VTT)').disabled"), true);
  await read(`(() => {const end=document.querySelectorAll('.speech-caption-cues input')[1];
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(end,'0.4');
    end.dispatchEvent(new Event('input',{bubbles:true}));end.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  downloadedName = '';
  await button('Download edited captions (VTT)');
  for (let i = 0; i < 200 && !downloadedName; i++) await delay(100);
  assert.equal(downloadedName, 'echa-edited-captions.vtt');
  const editedPath = join(downloads, downloadedName);
  for (let i = 0; i < 200 && !(await stat(editedPath).catch(() => null)); i++) await delay(100);
  assert.equal(await readFile(editedPath, 'utf8'), 'WEBVTT\n\n1\n00:00:00.000 --> 00:00:00.400\nCorrected caption\n');
  await rm(editedPath);
  async function setCaptionFile(path: string) {
    const doc = await client.send('DOM.getDocument', {}, session);
    const input = await client.send('DOM.querySelector', { nodeId: (doc.root as { nodeId: number }).nodeId, selector: '.speech-caption-editor input[type=file]' }, session);
    assert.ok(input.nodeId); await client.send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [path] }, session);
  }
  await setCaptionFile(invalidCaptions);
  await until("document.querySelector('.speech-caption-editor [role=alert]')?.textContent.includes('Choose a plain WebVTT')", 'invalid caption import');
  assert.equal(await read("document.querySelector('.speech-caption-cues textarea').value"), 'Corrected caption', 'Invalid import preserves edits');
  await setCaptionFile(captionsImport);
  await until("document.querySelector('.speech-caption-cues textarea')?.value === 'Imported caption'", 'caption import');
  downloadedName = ''; await button('Download edited captions (VTT)');
  for (let i = 0; i < 200 && !downloadedName; i++) await delay(100);
  const importedPath = join(downloads, downloadedName);
  assert.equal(downloadedName, 'echa-edited-captions.vtt');
  const expectedImported = 'WEBVTT\n\n1\n00:00:00.100 --> 00:00:00.400\nImported caption\n';
  for (let i = 0; i < 200 && (await stat(importedPath).catch(() => null))?.size !== Buffer.byteLength(expectedImported); i++) await delay(100);
  assert.equal(await readFile(importedPath, 'utf8'), expectedImported);
  unsubscribe();
  assert.equal(await read('document.querySelector("#message-draft").value'), '', 'Export does not add or send the transcript');
  await button('Add transcript to draft');
  await until('document.querySelector("#message-draft").value === "Reviewed audio text"', 'draft updated');
  assert.deepEqual(mutations, []);
  await read('window.__audioFixture.hold=true');
  await setFile(source); await click('[data-audio-consent]'); await button('Transcribe locally');
  await until('window.__audioFixture.calls === 2', 'held transcription');
  await button('Cancel transcription');
  await until('document.querySelector(".audio-transcription-import [role=status]")?.textContent.includes("cancelled")', 'cancel');
  assert.equal(await read('window.__audioFixture.workers.every(w=>w.closed)'), true);
  await click('#workspace-home'); await until('document.querySelector("#project-context-select")', 'project selector');
  await selectProject(other.id);
  await click('#workspace-chat'); await until('document.querySelector(".audio-transcription-import")', 'new scope');
  assert.equal(await read('document.querySelector(".audio-import-review") === null'), true);
  assert.equal(await read('document.querySelector("[data-audio-consent]").checked'), false);
  assert.deepEqual(mutations, []);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, syntheticPcm: true,
    deterministicTranscription: true, intervalPreview: true, intervalSeeking: true, captionAudition: true, explicitIntervalDownload: true, reviewedTextDownload: true, transcriptImport: true, webvttDownload: true, editedCaptions: true, invalidRejected: true, consent: true, editedDraft: true, cancelledWorker: true,
    scopeCleanup: true, audioUploads: 0, limitation: 'Real speech recognition and physical microphones were not tested.' }));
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
