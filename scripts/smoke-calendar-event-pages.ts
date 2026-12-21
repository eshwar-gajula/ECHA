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

const executable = discoverBrowserExecutable(); assert.ok(executable);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-calendar-pages-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown, stage = 'fixture';
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Calendar pagination fixture');
  const other = store.createProject('Private calendar project');
  store.setProjectPrivacyPolicy(other.id, 0, 'local-only');
  process.env.ECHA_GOOGLE_CALENDAR_ACCESS_TOKEN = 'fixture-calendar-token-123456789';
  process.env.ECHA_GOOGLE_CALENDAR_TOKEN_EXPIRES_AT = new Date(Date.now() + 3_600_000).toISOString();
  const originalFetch = globalThis.fetch;
  let providerCalls = 0;
  globalThis.fetch = (async (input, init) => {
    const url = new URL(String(input));
    if (url.origin !== 'https://www.googleapis.com') return originalFetch(input, init);
    assert.equal(url.pathname, '/calendar/v3/calendars/primary/events');
    providerCalls++;
    const body = url.searchParams.get('fields') === 'kind' ? { kind: 'calendar#events' } :
      url.searchParams.has('pageToken') ? { items: [{ id: 'second', summary: 'Release review', start: { date: '2027-01-15' }, end: { date: '2027-01-17' } }] } :
      { items: [{ id: 'first', summary: 'Planning meeting', start: { dateTime: '2027-01-15T10:00:00Z' }, end: { dateTime: '2027-01-15T11:00:00Z' } }], nextPageToken: 'opaque-cursor' };
    return Response.json(body);
  }) as typeof fetch;
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  let connected = false;
  page = await createPage(browser.client, `${origin}/`, undefined, request => {
    if (!connected && request.method === 'POST' && request.url === `${origin}/v1/projects/${project.id}/connectors/google-calendar/connect`) { connected = true; return true; }
    return false;
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return false;e.click();return true})()`), true);
  }
  async function activate(selector: string) {
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return false;e.focus();return document.activeElement===e})()`), true);
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }, session);
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, session);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()"); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(project.id)})`, 'project option');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('#workspace-apps');
  stage = 'calendar consent';
  await until("document.querySelector('#calendar-connector-title')", 'Calendar panel');
  const button = (name: string) => `Array.from(document.querySelectorAll('button')).find(e=>e.textContent.trim()===${JSON.stringify(name)})`;
  await until(`${button('Connect Google Calendar')} && ${button('Connect Google Calendar')}.disabled`, 'Consent required');
  await click('section[aria-labelledby="calendar-connector-title"] input[type=checkbox]');
  await read(`${button('Connect Google Calendar')}.click()`);
  await until(`${button('List upcoming events')} && !${button('List upcoming events')}.disabled`, 'Connected');
  await read(`${button('List upcoming events')}.click()`);
  stage = 'calendar first page';
  await until("document.activeElement?.id === 'calendar-events-title'", 'Results heading focus');
  assert.equal(await read("document.querySelector('[aria-label=\"Calendar events\"]')?.textContent.includes('Planning meeting')"), true);
  await read(`${button('Next events page')}.focus()`);
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }, session);
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, session);
  stage = 'calendar second page';
  await until("document.querySelector('#calendar-events-title')?.textContent.includes('Page 2') && document.activeElement?.id === 'calendar-events-title'", 'Second page focused');
  assert.equal(await read("document.querySelector('[aria-label=\"Calendar events\"]')?.textContent.includes('All day')"), true);
  await read(`${button('Previous events page')}.click()`);
  await until("document.querySelector('#calendar-events-title')?.textContent.includes('Page 1') && document.activeElement?.id === 'calendar-events-title'", 'Previous page focused');
  assert.equal(store.getProjectPrivacyPolicy(other.id)?.privacy, 'local-only');
  assert.equal(providerCalls, 4);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realApi: true,
    providerTransport: 'fixture', consent: true, keyboardPagination: true, focusRestored: true, previousPage: true }));
} catch (error) { failure = new Error(`Calendar pagination smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error }); }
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
