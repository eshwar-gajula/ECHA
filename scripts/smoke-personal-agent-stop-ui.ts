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

const executable = discoverBrowserExecutable();
assert.ok(executable);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-personal-stop-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Personal automation fixture');
  const agent = store.createPersonalAgent(project.id, { name: 'Planner', goal: 'Review project work', privacy: 'local-only' });
  const schedule = store.createPersonalAgentSchedule(project.id, agent.id, { objective: 'Daily review', localDateTime: '2099-01-01T10:00', timeZone: 'UTC', misfirePolicy: 'skip', backgroundAllowed: false }, 'fixture-schedule').schedule;
  const trigger = store.createPersonalAgentEventTrigger(project.id, agent.id, { eventType: 'task.failed', objective: 'Review failure', backgroundAllowed: false, notificationsEnabled: false, quietHours: null }, 'fixture-trigger').trigger;
  const registry = new ModelRegistry([]), token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve(process.env.ECHA_SMOKE_WEB_DIR ?? 'web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`, undefined, request =>
    request.method === 'DELETE' && [schedule.id, trigger.id].some(id => new URL(String(request.url)).pathname.endsWith('/' + id)));
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 35_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    await until(`document.querySelector(${JSON.stringify(selector)})`, selector);
    assert.equal(await read<boolean>(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(e.disabled)return false;e.focus();e.click();return true})()`), true);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()"); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(project.id)})`, 'project');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('#workspace-agents');
  const button = (label: string) => `Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(label)})`;
  const scheduleCard = `document.querySelector('[data-schedule-id="${schedule.id}"]')`;
  await until(scheduleCard, 'schedule card');
  await read(`${scheduleCard}.querySelector('button[aria-label]').focus(); ${scheduleCard}.querySelector('button[aria-label]').click()`);
  await until("document.activeElement?.textContent === 'Keep schedule'", 'safe focus');
  await read("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  await until("document.activeElement?.getAttribute('aria-label') === 'Disable schedule: Daily review'", 'cancel focus');
  assert.equal(store.listPersonalAgentSchedules(project.id, agent.id)?.schedules[0]?.state, 'scheduled');
  await read(`(${button('Disable schedule')}).click()`);
  await read(`(${button('Confirm disable schedule')}).click()`);
  await until(`${scheduleCard}.textContent.includes('Disabled')`, 'schedule disabled');
  assert.equal(store.listPersonalAgentSchedules(project.id, agent.id)?.schedules[0]?.state, 'disabled');
  await until(`${button('Revoke trigger')}`, 'trigger');
  await read(`(${button('Revoke trigger')}).click()`);
  await until("document.activeElement?.textContent === 'Keep trigger'", 'trigger safe focus');
  await read(`(${button('Confirm revoke trigger')}).click()`);
  await until("document.body.textContent.includes('Revoked')", 'trigger revoked');
  assert.equal(store.listPersonalAgentEventTriggers(project.id, agent.id)?.triggers[0]?.state, 'disabled');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realSchedule: true, realTrigger: true, confirmation: true, cancelFocus: true }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { await app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
