import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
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

// Opt-in live probe. Only synthetic text is indexed and sent to the loopback model.
assert.equal(process.argv.includes('--live'), true, 'Pass --live to use the configured local Ollama embedding model');
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
process.env.ECHA_OLLAMA_EMBEDDING_URL = process.env.ECHA_OLLAMA_EMBEDDING_URL ?? 'http://127.0.0.1:11411';
process.env.ECHA_OLLAMA_EMBEDDING_MODEL = process.env.ECHA_OLLAMA_EMBEDDING_MODEL ?? 'nomic-embed-text:latest';
const directory = await mkdtemp(join(tmpdir(), 'echa-semantic-ui-'));
process.env.ECHA_WORKSPACE_ROOT = directory;
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined;
let server: ReturnType<typeof serve> | undefined, browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined, failure: unknown;
let stage = 'fixture';
try {
  const workspace = join(directory, 'workspace');
  await mkdir(workspace);
  store = new Store(join(directory, 'echa.db'));
  const project = store.createProject('Semantic smoke'), other = store.createProject('Empty semantic project');
  for (const item of [project, other]) {
    const privacy = store.getProjectPrivacyPolicy(item.id)!;
    store.setProjectPrivacyPolicy(item.id, privacy.revision, 'local-only');
  }
  const documents = [
    { path: 'bicycle.md', content: 'Repair a flat bicycle tire by removing the wheel, replacing the inner tube, and inflating it.' },
    { path: 'bread.md', content: 'Bake sourdough bread by mixing flour, water, salt, and a fermented starter.' }
  ];
  for (const document of documents) await writeFile(join(workspace, document.path), document.content);
  store.syncKnowledgeDocuments(project.id, workspace, documents.map(document => ({ ...document,
    sha256: createHash('sha256').update(document.content).digest('hex'), bytes: Buffer.byteLength(document.content), modifiedAt: new Date().toISOString()
  })), null);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const localServer = server;
  if (!localServer.address()) await new Promise<void>((ok, fail) => { localServer.once('listening', ok); localServer.once('error', fail); });
  const address = localServer.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `${origin}/`, undefined, request =>
    ['Fetch', 'XHR'].includes(String(request.resourceType)) && (request.method === 'GET' ||
      (request.method === 'POST' && request.url === `${origin}/v1/projects/${project.id}/knowledge/semantic`)));
  const client = browser.client, session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string, timeout = 120_000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { if (await read<boolean>(expression)) return; await delay(150); }
    const state = await read(`({ alerts: [...document.querySelectorAll('[role=alert]')].map(x => x.textContent?.slice(0,120)), semantic: document.querySelector('.semantic-knowledge-controls')?.textContent?.slice(0,300) })`);
    throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(state)}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const x = document.querySelector(${JSON.stringify(selector)}); if (!x || x.disabled) return false; x.click(); return true; })()`), true);
  }
  const button = (label: string) => `[...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(label)})`;
  async function clickText(label: string) {
    assert.equal(await read<boolean>(`(() => { const x = ${button(label)}; if (!x || x.disabled) return false; x.click(); return true; })()`), true);
  }
  stage = 'unlock';
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("!!document.querySelector('#workspace-settings')", 'navigation');
  await until("!!document.querySelector('#project-context-select')", 'project selector');
  await read(`(() => { const x = document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(x,${JSON.stringify(project.id)}); x.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await click('#workspace-settings');
  stage = 'build';
  await until(`!!(${button('Build semantic index')}) && !(${button('Build semantic index')}).disabled`, 'build control');
  await clickText('Build semantic index');
  await until("document.querySelector('.semantic-knowledge-controls')?.textContent.includes('Semantic index is ready')", 'real embedding build');
  stage = 'search';
  await read("(() => { const x = document.querySelector('#knowledge-search-mode'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(x,'semantic'); x.dispatchEvent(new Event('change',{bubbles:true})); })()");
  await until("document.querySelector('#knowledge-search-mode')?.value === 'semantic'", 'semantic selection');
  await read("document.querySelector('#knowledge-query').focus()");
  await client.send('Input.insertText', { text: 'How can I fix a punctured bike wheel?' }, session);
  await clickText('Search files');
  await until("[...document.querySelectorAll('.knowledge-result')].some(x => x.textContent.includes('bicycle.md'))", 'verified semantic result');
  const first = await read<string>("document.querySelector('.knowledge-result strong').textContent");
  assert.equal(first, 'bicycle.md');
  stage = 'project isolation';
  await read(`(() => { const x = document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(x,${JSON.stringify(other.id)}); x.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await until("document.querySelector('.semantic-knowledge-controls')?.textContent.includes('Semantic index has not been built')", 'isolated project status');
  assert.equal(await read("document.querySelectorAll('.knowledge-result').length"), 0);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, liveLocalEmbedding: true,
    explicitBuild: true, semanticSearch: true, sourceHashVerified: true, projectIsolation: true }));
} catch (error) { failure = new Error(`Semantic UI smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error }); }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) { if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`); else failure = new AggregateError(errors, 'Isolated cleanup failed'); }
}
if (failure) throw failure;
