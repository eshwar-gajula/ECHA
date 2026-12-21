import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { Store } from '../src/storage.js';

const executable = discoverBrowserExecutable(), addon = loadNativeWorkspaceAddon();
assert.ok(executable && addon, 'Installed browser and native workspace capability required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-skill-editor-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined;
let server: ReturnType<typeof serve> | undefined, browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined, failure: unknown;
let stage = 'fixture';
try {
  const workspace = join(directory, 'workspace'), skillFile = join(workspace, '.echa', 'skills', 'review', 'SKILL.md');
  await mkdir(join(workspace, '.echa', 'skills', 'review'), { recursive: true });
  const source = (body: string) => `---\nname: review\ndescription: Review source files\nversion: 1.0.0\n---\n${body}`;
  await writeFile(skillFile, source('Original instructions'));
  store = new Store(join(directory, 'echa.db'));
  const project = store.createProject('Skill editor smoke');
  store.syncKnowledgeDocuments(project.id, workspace, [], null);
  const models = new ModelRegistry([]), harness = new Harness(store, models, directory, undefined, undefined, addon);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, models, resolve('web/dist'), harness);
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const localServer = server;
  if (!localServer.address()) await new Promise<void>((ok, fail) => { localServer.once('listening', ok); localServer.once('error', fail); });
  const address = localServer.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`, base = `${origin}/v1/projects/${project.id}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `${origin}/`, undefined, request => request.resourceType === 'Fetch' || request.resourceType === 'XHR'
    ? request.method === 'GET' || (request.method === 'POST' && request.url === `${base}/skills/catalog`) ||
      (request.method === 'PUT' && request.url === `${base}/skills/review/source`) : false);
  const client = browser.client, session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) { if (await read<boolean>(expression)) return; await delay(100); }
    const state = await read(`({ alerts: [...document.querySelectorAll('[role=alert],[role=status]')].map(x => x.textContent?.slice(0,120)), editor: !!document.querySelector('#skill-source-editor') })`);
    throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(state)}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); if (!element || element.disabled) return false; element.click(); return true; })()`), true);
  }
  const button = (label: string) => `[...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(label)})`;
  async function clickText(label: string) {
    assert.equal(await read<boolean>(`(() => { const element = ${button(label)}; if (!element || element.disabled) return false; element.click(); return true; })()`), true);
  }
  async function replaceText(selector: string, value: string) {
    await read(`document.querySelector(${JSON.stringify(selector)}).focus(); document.querySelector(${JSON.stringify(selector)}).select()`);
    await client.send('Input.insertText', { text: value }, session);
    await until(`document.querySelector(${JSON.stringify(selector)}).value === ${JSON.stringify(value)}`, 'input value');
  }
  stage = 'unlock';
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("!!document.querySelector('#workspace-projects')", 'navigation');
  await click('#workspace-projects');
  await until("!!document.querySelector('#skill-workspace-root')", 'catalog form');
  stage = 'catalog';
  await replaceText('#skill-workspace-root', workspace);
  await click('form:has(#skill-workspace-root) button[type=submit]');
  await until(`!!(${button('Edit review')})`, 'edit action');
  await clickText('Edit review');
  await until(`!!(${button('Open loaded source')})`, 'loaded source');
  await clickText('Open loaded source');
  await until("!!document.querySelector('#skill-source-editor')", 'editor');
  assert.equal(await read<boolean>(`document.body.textContent.includes(${JSON.stringify(workspace)})`), true, 'reviewed workspace is visible');
  stage = 'review and save';
  await replaceText('#skill-source-editor', source('Updated instructions'));
  await clickText('Review changes');
  await until(`!!(${button('Confirm save')})`, 'review');
  assert.equal(await read("!!document.querySelector('details summary')"), true);
  await clickText('Confirm save');
  await until("[...document.querySelectorAll('[role=status]')].some(x => x.textContent.includes('Skill saved'))", 'save');
  assert.equal(await readFile(skillFile, 'utf8'), source('Updated instructions'));
  stage = 'conflict and reload';
  await clickText('Edit review');
  await until(`!!(${button('Open loaded source')})`, 'reopened source');
  await clickText('Open loaded source');
  await until("!!document.querySelector('#skill-source-editor')", 'reopened editor');
  await replaceText('#skill-source-editor', source('Conflicting edit'));
  await writeFile(skillFile, source('External update'));
  await clickText('Review changes'); await clickText('Confirm save');
  await until("[...document.querySelectorAll('[role=status]')].some(x => x.textContent.includes('changed'))", 'conflict');
  assert.equal(await readFile(skillFile, 'utf8'), source('External update'));
  await clickText('Reload latest source');
  await until(`document.querySelector('#skill-source-editor').value === ${JSON.stringify(source('External update'))}`, 'reload');
  await clickText('Cancel editing');
  await until("!document.querySelector('#skill-source-editor')", 'cancel');
  assert.equal(await readFile(skillFile, 'utf8'), source('External update'));
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, nativeFilesystem: true,
    reviewAndSave: true, conflictAndReload: true, cancel: true, inference: false }));
} catch (error) { failure = new Error(`Skill editor smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error }); }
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
