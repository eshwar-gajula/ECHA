import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createCanvas } from '@napi-rs/canvas';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { ModelRegistry } from '../src/models.js';
import { ProjectImageAssets } from '../src/project-image-assets.js';
import { Store } from '../src/storage.js';

const directory = await mkdtemp(join(tmpdir(), 'echa-image-chat-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let registry: ModelRegistry | undefined, failure: unknown;
try {
  const executable = discoverBrowserExecutable(); assert.ok(executable);
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Image chat fixture'), other = store.createProject('Other project');
  const conversation = store.createConversation(project.id, 'Image conversation');
  store.createConversation(other.id, 'Other conversation');
  const canvas = createCanvas(256, 256), context = canvas.getContext('2d');
  context.fillStyle = '#fff'; context.fillRect(0, 0, 256, 256); context.fillStyle = '#111'; context.font = 'bold 32px sans-serif'; context.fillText('Blue square', 10, 80);
  const assets = new ProjectImageAssets(store.db);
  const saved = await assets.save(project.id, 'Reviewed image', canvas.toBuffer('image/png'), 'fixture-image', new AbortController().signal);
  let requests = 0;
  registry = new ModelRegistry([{ id: 'fixture-local', kind: 'local', baseUrl: 'http://127.0.0.1:12345/v1' }],
    (async (input, init) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture-model', capabilities: ['chat'] }] });
      if (!JSON.parse(String(init?.body)).stream) return Response.json({ choices: [{ message: { content: 'Probe' }, finish_reason: 'stop' }] });
      requests++;
      return new Response('data: {"choices":[{"index":0,"delta":{"content":"Image received"}}]}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    }) as typeof fetch);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, process.env.ECHA_SMOKE_WEB_DIR ?? resolve('web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  page = await createPage(browser.client, origin + '/', undefined, req => typeof req.url === 'string' && req.url.startsWith(origin + '/v1/') && ['POST', 'PUT', 'DELETE'].includes(String(req.method)));
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out: ${label} ` + JSON.stringify(await read('document.body.innerText.slice(-1800)')));
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return false;e.click();return true})()`), true);
  }
  async function clickText(selector: string, text: string) {
    assert.equal(await read<boolean>(`(() => {const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.includes(${JSON.stringify(text)}));if(!e||e.disabled)return false;e.click();return true})()`), true);
  }
  async function switchProject(id: string) {
    await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(id)});e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(id)}`, 'project switch');
  }
  await until('document.querySelector("#api-token")', 'unlock');
  await read('document.querySelector("#api-token").focus()'); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until('document.querySelector("#project-context-select")?.options.length >= 2', 'projects');
  if (await read<string>('document.querySelector("#project-context-select").value') !== project.id) await switchProject(project.id);
  await click('#workspace-chat');
  await until('document.querySelector("#message-draft") && !document.querySelector("#message-draft").disabled', 'composer');
  await until(`[...document.querySelectorAll('.composer-media-capture button')].some(e=>e.textContent.includes('Choose project image') && !e.disabled)`, 'project image picker');
  await clickText('.composer-media-capture button', 'Choose project image');
  await until(`[...document.querySelectorAll('.composer-media-capture button')].some(e=>e.textContent.includes('Attach Reviewed image'))`, 'saved image');
  assert.equal(requests, 0);
  await clickText('.composer-media-capture button', 'Attach Reviewed image');
  await until('document.querySelector(".attachment-staging")?.textContent.includes("Reviewed-image")', 'staged image');
  assert.equal(requests, 0);
  await read('document.querySelector("#message-draft").focus()'); await client.send('Input.insertText', { text: 'Describe this image' }, session);
  await click('[aria-label="Send message"]');
  await until('document.body.textContent.includes("Image received") && !document.querySelector(".stop-button")', 'saved reply');
  const messages = store.listMessages(project.id, conversation.id) ?? [];
  const user = messages.find(message => message.role === 'user');
  assert.equal(user?.attachments?.length, 1); assert.equal(user?.attachments?.[0]?.sha256, saved.asset.sha256);
  await click('#workspace-home');
  await until('document.querySelector("#project-context-select")', 'workspace project selector');
  await switchProject(other.id);
  await click('#workspace-chat');
  await until('document.querySelector("#message-draft") && !document.querySelector("#message-draft").disabled', 'other composer');
  await clickText('.composer-media-capture button', 'Choose project image');
  await until('document.querySelector(".composer-media-capture")?.textContent.includes("No saved images")', 'isolated library');
  assert.equal(requests, 1);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, selectedExplicitly: true,
    validatedAttachment: true, projectIsolation: true, fixtureInference: true, liveInference: false, requests }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); registry?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
