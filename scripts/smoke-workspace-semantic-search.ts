import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

// The loopback embedding fixture exercises the real index and API without claiming live inference.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-workspace-semantic-'));
const originalEnv = { root: process.env.ECHA_WORKSPACE_ROOT, url: process.env.ECHA_OLLAMA_EMBEDDING_URL,
  model: process.env.ECHA_OLLAMA_EMBEDDING_MODEL };
let embedding: Server | undefined, server: ReturnType<typeof serve> | undefined;
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  const model = 'fixture-embed:local', digest = 'a'.repeat(64);
  const embedded: string[] = [];
  embedding = createServer(async (request, response) => {
    response.setHeader('content-type', 'application/json');
    if (request.url === '/api/tags') { response.end(JSON.stringify({ models: [{ name: model, model, digest }] })); return; }
    if (request.url === '/api/show') { response.end(JSON.stringify({ capabilities: ['embedding'] })); return; }
    if (request.url === '/api/embed') {
      let body = '';
      for await (const chunk of request) body += String(chunk);
      const input = (JSON.parse(body) as { input: string[] }).input;
      embedded.push(...input);
      response.end(JSON.stringify({ model, embeddings: input.map(value => /bicycle|punctured wheel/iu.test(value) ? [1, 0] : [0, 1]) }));
      return;
    }
    response.statusCode = 404; response.end('{}');
  });
  await new Promise<void>((ok, fail) => { embedding!.once('error', fail); embedding!.listen(0, '127.0.0.1', ok); });
  const embedAddress = embedding.address(); assert.ok(embedAddress && typeof embedAddress !== 'string');
  process.env.ECHA_WORKSPACE_ROOT = directory;
  process.env.ECHA_OLLAMA_EMBEDDING_URL = `http://127.0.0.1:${embedAddress.port}`;
  process.env.ECHA_OLLAMA_EMBEDDING_MODEL = model;
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Search with index'), other = store.createProject('Search without index');
  const workspace = join(directory, 'workspace'); await mkdir(workspace);
  const documents = [
    { path: 'bicycle.md', content: 'Repair a bicycle tire by replacing the inner tube.' },
    { path: 'bread.md', content: 'Bake sourdough bread with flour and a starter.' }
  ];
  for (const document of documents) await writeFile(join(workspace, document.path), document.content);
  store.syncKnowledgeDocuments(project.id, workspace, documents.map(document => ({ ...document,
    sha256: createHash('sha256').update(document.content).digest('hex'), bytes: Buffer.byteLength(document.content),
    modifiedAt: new Date().toISOString() })), null);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app; const searches: string[] = [];
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => {
    if (new URL(request.url).pathname.endsWith('/knowledge/search')) searches.push(new URL(request.url).search);
    return api.fetch(request);
  } });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const build = await fetch(`${origin}/v1/projects/${project.id}/knowledge/semantic`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(build.status, 200, 'The actual semantic index must build successfully');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `${origin}/`);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const e=document.querySelector(${JSON.stringify(selector)}); if(!e||e.disabled)return false; e.click();return true; })()`), true);
  }
  async function select(selector: string, value: string) {
    await read(`(() => {const e=document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  }
  async function projectSelect(id: string) {
    await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(id)})`, 'project option');
    await select('#project-context-select', id);
    await until(`document.querySelector('#project-context-select')?.value===${JSON.stringify(id)}`, 'project selected');
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session); await click('.unlock-card button');
  await projectSelect(project.id);
  await click('.command-palette-trigger');
  await until("document.querySelector('dialog[open] #command-palette-search')", 'palette');
  await read("document.querySelector('#command-palette-search').focus()");
  await client.send('Input.insertText', { text: 'punctured wheel' }, session);
  await until("document.querySelector('#workspace-file-search-mode option[value=semantic]') && !document.querySelector('#workspace-file-search-mode option[value=semantic]').disabled", 'ready semantic method');
  const dom = await client.send('DOM.getDocument', {}, session);
  const node = await client.send('DOM.querySelector', { nodeId: (dom.root as { nodeId: number }).nodeId, selector: '#workspace-file-search-mode' }, session);
  const tree = await client.send('Accessibility.getPartialAXTree', { nodeId: node.nodeId, fetchRelatives: false }, session);
  assert.equal((tree.nodes as Array<{ name?: { value?: string } }>)[0]?.name?.value, 'File search method');
  await until("document.querySelector('[aria-label=\"Matching files\"]') === null && document.querySelector('.workspace-search-results')?.textContent.includes('0 project matches')", 'keyword results');
  assert.ok(searches.some(query => !query.includes('mode=semantic')));
  await select('#workspace-file-search-mode', 'semantic');
  await until("document.querySelector('[aria-label=\"Matching files\"]')?.textContent.includes('bicycle.md')", 'meaning result');
  assert.ok(searches.some(query => query.includes('mode=semantic')));
  assert.ok(embedded.includes('punctured wheel'));
  await select('#workspace-file-search-mode', 'hybrid');
  await until("document.querySelector('#workspace-file-search-mode')?.value === 'hybrid' && document.querySelector('[aria-label=\"Matching files\"]')?.textContent.includes('bicycle.md')", 'hybrid result');
  assert.ok(searches.some(query => query.includes('mode=hybrid')));
  await click('[aria-label="Matching files"] button');
  await until("document.querySelector('.workspace-source-dialog[open] pre')?.textContent.includes('Repair a bicycle tire')", 'hash-verified source preview');
  await click('.workspace-source-dialog button');
  await projectSelect(other.id);
  await click('.command-palette-trigger');
  await read("document.querySelector('#command-palette-search').focus()");
  await client.send('Input.insertText', { text: 'punctured wheel' }, session);
  await until("document.querySelector('#workspace-file-search-mode option[value=semantic]')?.disabled === true", 'unavailable semantic method');
  assert.equal(await read("document.querySelector('#workspace-file-search-mode option[value=hybrid]').disabled"), true);
  assert.equal(await read("document.querySelector('#workspace-file-search-mode').value"), 'lexical');
  assert.equal(await read("Boolean(document.querySelector('[aria-label=\"Matching files\"]'))"), false);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realApi: true,
    realSqliteIndex: true, embeddingProtocolFixture: true, liveModelInference: false, accessibleMethodName: true,
    keywordMeaningAndHybrid: true, verifiedPreview: true, projectIsolation: true, unavailableMethodDisabled: true }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  if (embedding) try { embedding.closeAllConnections(); const s = embedding; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  for (const [key, value] of Object.entries({ ECHA_WORKSPACE_ROOT: originalEnv.root, ECHA_OLLAMA_EMBEDDING_URL: originalEnv.url,
    ECHA_OLLAMA_EMBEDDING_MODEL: originalEnv.model })) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
