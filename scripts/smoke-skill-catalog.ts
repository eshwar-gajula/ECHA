import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { ModelRegistry } from '../src/models.js';
import { getBundledPlugin } from '../src/plugins.js';
import { Store } from '../src/storage.js';

const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-skill-catalog-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined;
let server: ReturnType<typeof serve> | undefined, browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined, failure: unknown;
let stage = 'fixture';
try {
  const projectRoot = join(directory, 'project-workspace'), userRoot = join(directory, 'user-root');
  for (const [root, name] of [[projectRoot, 'project-review'], [userRoot, 'user-review']] as const) {
    const folder = join(root, '.echa', 'skills', name);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'SKILL.md'), `---\nname: ${name}\ndescription: Review evidence\nversion: 1.0.0\n---\nPrivate instruction body`);
  }
  store = new Store(join(directory, 'echa.db'));
  const project = store.createProject('Skill catalog smoke');
  const privacy = store.getProjectPrivacyPolicy(project.id)!;
  store.setProjectPrivacyPolicy(project.id, privacy.revision, 'local-only');
  const plugin = getBundledPlugin('echa.sample.research-tools')!;
  store.installProjectPlugin(project.id, plugin);
  store.setProjectPluginStatus(project.id, plugin.id, 'enabled', ['skills.read']);
  const models = new ModelRegistry([]);
  const harness = new Harness(store, models, directory, undefined, undefined, undefined, undefined, undefined, undefined, userRoot);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, models, resolve('web/dist'), harness);
  const api = app;
  let catalogFailure = '';
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const response = await api.fetch(request);
    if (new URL(request.url).pathname.endsWith('/skills/catalog') && !response.ok) {
      const body = await response.clone().json() as { error?: string };
      catalogFailure = `${response.status} ${body.error ?? 'unknown'}`;
    }
    return response;
  } });
  const localServer = server;
  if (!localServer.address()) await new Promise<void>((ok, fail) => { localServer.once('listening', ok); localServer.once('error', fail); });
  const address = localServer.address();
  assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  const catalogUrl = `${origin}/v1/projects/${project.id}/skills/catalog`;
  page = await createPage(browser.client, `${origin}/`, undefined, request =>
    request.url === catalogUrl && request.method === 'POST' && ['Fetch', 'XHR'].includes(String(request.resourceType)));
  const client = browser.client, session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) { if (await read<boolean>(expression)) return; if (catalogFailure) throw new Error(`Catalog request failed: ${catalogFailure}`); await delay(100); }
    const state = await read(`({ inputPresent: !!document.querySelector('#skill-workspace-root'), inputLength: document.querySelector('#skill-workspace-root')?.value.length,
      alerts: [...document.querySelectorAll('[role=alert]')].map(x => x.textContent?.slice(0, 120)),
      button: document.querySelector('form:has(#skill-workspace-root) button')?.textContent, catalog: document.querySelector('#project-skills-title')?.parentElement?.textContent?.slice(0, 180) })`);
    throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(state)} ${catalogFailure}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); if (!element) return false; element.click(); return true; })()`), true);
  }
  stage = 'unlock';
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until("!!document.querySelector('#workspace-projects')", 'navigation');
  stage = 'catalog';
  await click('#workspace-projects');
  await until("!!document.querySelector('#skill-workspace-root')", 'catalog form');
  assert.equal(await read("!!document.querySelector('[aria-label=\"Available skills\"]')"), false);
  await read("document.querySelector('#skill-workspace-root').focus()");
  await until("document.activeElement?.id === 'skill-workspace-root'", 'workspace focus');
  await client.send('Input.insertText', { text: projectRoot }, session);
  await until(`document.querySelector('#skill-workspace-root').value === ${JSON.stringify(projectRoot)}`, 'workspace input');
  await click('form:has(#skill-workspace-root) button[type=submit]');
  await until("!!document.querySelector('[aria-label=\"Available skills\"]')", 'skill metadata');
  const text = await read<string>("document.querySelector('[aria-label=\"Available skills\"]').textContent");
  for (const name of ['project-review', 'user-review', 'research-brief']) assert.ok(text.includes(name), name);
  assert.doesNotMatch(text, /Private instruction body/u);
  store.setProjectPluginStatus(project.id, plugin.id, 'revoked');
  await click('form:has(#skill-workspace-root) button[type=submit]');
  await until("!!document.querySelector('[aria-label=\"Available skills\"]') && !document.querySelector('[aria-label=\"Available skills\"]').textContent.includes('research-brief')", 'revoked grant refresh');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, scopedMetadata: true, revocationRefreshed: true, inference: false }));
} catch (error) { failure = new Error(`Skill catalog smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error }); }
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
