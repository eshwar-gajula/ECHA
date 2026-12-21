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

const directory = await mkdtemp(join(tmpdir(), 'echa-memory-focus-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined, failure: unknown;
try {
  const executable = discoverBrowserExecutable(); assert.ok(executable);
  for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Memory focus fixture');
  const a = store.createMemory(project.id, 'First project note', 'user-note');
  const b = store.createMemory(project.id, 'Second project note', 'user-note');
  const token = randomBytes(32).toString('hex'); app = createApi(store, token, new ModelRegistry([]), process.env.ECHA_SMOKE_WEB_DIR ?? resolve('web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server; if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`; browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin + '/', undefined, req => req.method === 'DELETE' && typeof req.url === 'string' &&
    [a.id, b.id].some(id => req.url === `${origin}/v1/projects/${project.id}/memories/${id}`));
  const client = browser.client, session = page.sessionId, read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error('Timed out: ' + label + ' ' + JSON.stringify(await read('([...document.querySelectorAll("[role=alert]")].map(e=>e.textContent))')));
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return false;e.focus();e.click();return true})()`), true);
  }
  await until('document.querySelector("#api-token")', 'unlock');
  await read('document.querySelector("#api-token").focus()'); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button'); await until('document.querySelector("#workspace-memory")', 'memory navigation');
  await click('#workspace-memory'); await until('document.querySelectorAll(".memory-card").length === 2', 'memory list');
  const firstId = await read<string>('document.querySelector(".memory-card .memory-forget[id]").id');
  const otherId = firstId.endsWith(a.id) ? b.id : a.id;
  await click(`#${firstId}`); await until('document.activeElement?.id === "forget-memory-title"', 'confirmation focus');
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27 }, session);
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', windowsVirtualKeyCode: 27 }, session);
  await until(`document.activeElement?.id === ${JSON.stringify(firstId)}`, 'cancel focus restored');
  assert.equal(store.listMemories(project.id)!.length, 2);
  await click(`#${firstId}`);
  await read(`([...document.querySelectorAll('.memory-card button')].find(e=>e.textContent.includes('Confirm forgetting')).click())`);
  await until(`document.activeElement?.classList.contains('memory-card') && document.activeElement?.querySelector('#forget-memory-${otherId}')`, 'next memory focus');
  assert.equal(store.listMemories(project.id)!.length, 1);
  await click(`#forget-memory-${otherId}`);
  await read(`([...document.querySelectorAll('.memory-card button')].find(e=>e.textContent.includes('Confirm forgetting')).click())`);
  await until('document.activeElement?.id === "memory-list-title"', 'empty list focus');
  assert.equal(store.listMemories(project.id)!.length, 0);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, escapeRestoresTrigger: true, deleteFocusRecovery: true }));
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
