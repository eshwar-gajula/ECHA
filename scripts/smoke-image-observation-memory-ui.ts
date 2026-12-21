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

// Real production UI and Edge, synthetic Ollama responses. This does not verify model inference.
const directory = await mkdtemp(join(tmpdir(), 'echa-image-observation-memory-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let registry: ModelRegistry | undefined, failure: unknown;
try {
  const executable = discoverBrowserExecutable(); assert.ok(executable);
  for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Image analysis fixture'), other = store.createProject('Other project');
  const canvas = createCanvas(256, 256); canvas.getContext('2d').fillRect(0, 0, 256, 256);
  const image = await new ProjectImageAssets(store.db).save(project.id, 'Analysis fixture', canvas.toBuffer('image/png'), 'save-fixture', new AbortController().signal);
  const chats: any[] = [];
  registry = new ModelRegistry([{ id: 'fixture-ollama', kind: 'local', baseUrl: 'http://127.0.0.1:12345/v1' }],
    (async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: 'fixture-vision' }] });
      if (url.endsWith('/api/show')) return Response.json({ capabilities: ['vision', 'completion'] });
      if (url.endsWith('/api/chat')) { chats.push(JSON.parse(String(init?.body))); return Response.json({ message: { content: 'A dark square.' }, done: true }); }
      return Response.json({ data: [] });
    }) as typeof fetch);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, process.env.ECHA_SMOKE_WEB_DIR ?? resolve('web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin + '/', undefined, req => typeof req.url === 'string' && req.url.startsWith(origin + '/v1/') && ['POST', 'PUT', 'DELETE'].includes(String(req.method)));
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error('Timed out: ' + label + ' ' + JSON.stringify(await read('([...document.querySelectorAll("[role=alert]")].map(e=>e.textContent))')));
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return false;e.click();return true})()`), true);
  }
  async function switchProject(id: string) {
    await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(id)});e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(id)}`, 'project switch');
  }
  async function openLibrary() {
    await read(`(() => {const e=[...document.querySelectorAll('details')].find(e=>e.querySelector('summary')?.textContent==='Saved project images');if(e)e.open=true})()`);
  }
  await until('document.querySelector("#api-token")', 'unlock');
  await read('document.querySelector("#api-token").focus()'); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until('document.querySelector("#project-context-select")?.options.length >= 2', 'projects');
  if (await read<string>('document.querySelector("#project-context-select").value') !== project.id) await switchProject(project.id);
  await click('#workspace-artifacts'); await until('document.querySelector(".project-image-library")', 'library'); await openLibrary();
  await until(`document.querySelector('.project-image-library')?.textContent.includes('Analysis fixture')`, 'saved image');
  await read(`([...document.querySelectorAll('.project-image-library button')].find(e=>e.textContent.includes('Analysis fixture')).click())`);
  await until('document.querySelector(".project-image-analysis")', 'analysis form');
  await read(`([...document.querySelectorAll('.project-image-analysis button')].find(e=>e.textContent.includes('Find local vision models')).click())`);
  await until('document.querySelector(".project-image-analysis select option")', 'local model');
  assert.equal(chats.length, 0);
  assert.equal(await read<boolean>('document.querySelector(".project-image-analysis button[type=submit]").disabled'), true);
  await click('.project-image-analysis input[type=checkbox]'); await click('.project-image-analysis button[type=submit]');
  await until(`document.querySelector('.project-image-analysis [role=status]')?.textContent.includes('A dark square.')`, 'observation');
  assert.equal(chats.length, 1); assert.equal(chats[0].model, 'fixture-vision');
  assert.equal(chats[0].messages[1].images.length, 1);
  assert.equal((await import('node:crypto')).createHash('sha256').update(Buffer.from(chats[0].messages[1].images[0], 'base64')).digest('hex'), image.asset.sha256);
  assert.equal(Number(store.db.prepare('SELECT count(*) AS n FROM memories WHERE project_id=?').get(project.id)?.n), 0);
  await read(`([...document.querySelectorAll('.image-observation-memory button')].find(e=>e.textContent.includes('Review for project memory')).click())`);
  await until('document.querySelector(".image-observation-memory textarea")', 'review');
  assert.equal(await read<boolean>('document.querySelector(".image-observation-memory button[type=submit]").disabled'), true);
  await click('.image-observation-memory input[type=checkbox]');
  await click('.image-observation-memory button[type=submit]');
  await until(`document.querySelector('.image-observation-memory')?.textContent.includes('Reviewed note saved')`, 'saved note');
  const notes = store.listMemories(project.id)!;
  assert.equal(notes.length, 1); assert.ok(notes[0]!.content.includes(image.asset.sha256));
  assert.ok(notes[0]!.content.includes('fixture-vision')); assert.equal(store.listMemories(other.id)!.length, 0);
  await switchProject(other.id); await openLibrary();
  await until(`document.querySelector('.project-image-library')?.textContent.includes('No saved images yet')`, 'project isolation');
  assert.equal(await read<boolean>('Boolean(document.querySelector(".project-image-analysis"))'), false);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, fixtureOllamaCalls: chats.length, liveInference: false, consent: true, imageHashVerified: true, projectIsolation: true, reviewedMemorySaved: true }));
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
