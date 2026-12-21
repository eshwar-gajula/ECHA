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

const directory = await mkdtemp(join(tmpdir(), 'echa-inbox-navigation-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined, failure: unknown;
try {
  const executable = discoverBrowserExecutable(); assert.ok(executable);
  for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Inbox navigation fixture');
  function review(title: string) {
    const task = store!.createTask(project.id, title), running = store!.transitionTask(project.id, task.id, task.revision, 'running');
    return store!.transitionTask(project.id, running.id, running.revision, 'verifying');
  }
  const first = review('Review first task'), second = review('Review second task');
  const token = randomBytes(32).toString('hex'); app = createApi(store, token, new ModelRegistry([]), process.env.ECHA_SMOKE_WEB_DIR ?? resolve('web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server; if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`);
  const client = browser.client, session = page.sessionId, read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error('Timed out: ' + label + ' ' + JSON.stringify(await read('([...document.querySelectorAll("[role=alert]")].map(e=>e.textContent))')));
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return false;e.click();return true})()`), true);
  }
  await until('document.querySelector("#api-token")', 'unlock');
  await read('document.querySelector("#api-token").focus()'); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button'); await until('document.querySelector("#workspace-inbox")', 'inbox navigation');
  await click('#workspace-inbox');
  const nav = '.inbox-decision-navigation'; await until(`document.querySelector('${nav}')`, 'decision navigation');
  await read(`[...document.querySelectorAll('${nav} button')].find(e=>e.textContent.includes('Next decision')).click()`);
  await until(`document.activeElement?.matches('.activity-inbox-card h3')`, 'first decision focus');
  const firstTitle = await read<string>('document.activeElement.textContent');
  await read(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'PageDown',altKey:true,bubbles:true,cancelable:true}))`);
  await until(`document.activeElement?.matches('.activity-inbox-card h3') && document.activeElement.textContent !== ${JSON.stringify(firstTitle)}`, 'next keyboard focus');
  await read(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'PageUp',altKey:true,bubbles:true,cancelable:true}))`);
  await until(`document.activeElement?.textContent === ${JSON.stringify(firstTitle)}`, 'previous keyboard focus');
  const ids = [first.id, second.id]; assert.notEqual(ids[0], ids[1]);
  // Resolve the focused item externally to verify recovery on a live inbox refresh.
  const task = firstTitle === 'Review first task' ? first : second;
  store.transitionTask(project.id, task.id, task.revision, 'cancelled');
  await until(`document.activeElement?.matches('.activity-inbox-card h3') && document.activeElement.textContent !== ${JSON.stringify(firstTitle)}`, 'focus after removal');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, keyboardNavigation: true, liveRemovalFocusRecovery: true }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server; await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
