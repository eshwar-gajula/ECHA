import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../../dist/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../../dist/cdp.js';
import { discoverBrowserExecutable } from '../../dist/browser-task.js';
import { personalAgentMemoryContext } from '../../dist/personal-agent-memory.js';
import { Store } from '../../dist/storage.js';

const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required.');
const directory = await mkdtemp(join(tmpdir(), 'echa-agent-memory-ui-'));
let store, app, server, browser, page, failure;
let stage = 'fixture';
try {
  store = new Store(join(directory, 'echa.db'));
  const project = store.createProject('Agent memory fixture');
  const agent = store.createPersonalAgent(project.id, { name: 'Memory assistant', goal: 'Review project decisions', privacy: 'cloud-assisted' });
  const other = store.createPersonalAgent(project.id, { name: 'Other assistant', goal: 'Review separate decisions' });
  const task = store.createPersonalAgentTask(project.id, agent.id, 'Review decisions');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, undefined, resolve('web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  if (!server.address()) await new Promise((ok, fail) => { server.once('listening', ok); server.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const base = `/v1/projects/${project.id}/personal-agents/${agent.id}/memory`;
  browser = await launchIsolatedBrowser(executable);
  const permitted = new Set(['local', 'cloud', 'delete']);
  page = await createPage(browser.client, origin, undefined, request => {
    if (typeof request.url !== 'string') return false;
    const url = new URL(request.url);
    if (url.origin !== origin || url.search) return false;
    if (request.method === 'POST' && url.pathname === base && typeof request.postData === 'string') {
      let body; try { body = JSON.parse(request.postData); } catch { return false; }
      const kind = body.content === 'Local fixture note' && body.cloudAllowed === false ? 'local' :
        body.content === 'Cloud fixture note' && body.cloudAllowed === true ? 'cloud' : null;
      if (kind && permitted.delete(kind)) return true;
    }
    if (request.method === 'DELETE' && url.pathname.startsWith(base + '/') && permitted.has('delete')) {
      const id = url.pathname.slice(base.length + 1);
      const local = store.db.prepare('SELECT id FROM personal_agent_memory WHERE project_id=? AND agent_id=? AND content=?').get(project.id, agent.id, 'Local fixture note');
      if (id === local?.id) { permitted.delete('delete'); return true; }
    }
    return false;
  });
  const session = page.sessionId, client = browser.client;
  const read = expression => evaluate(client, session, expression);
  async function until(expression, label) {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) { if (await read(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector) {
    await until(`document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled`, selector);
    await read(`document.querySelector(${JSON.stringify(selector)}).click()`);
  }
  async function fill(selector, text) {
    await until(`document.querySelector(${JSON.stringify(selector)})`, selector);
    await read(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await client.send('Input.insertText', { text }, session);
  }
  stage = 'unlock';
  await fill('#api-token', token); await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options ?? []).some(o=>o.value===${JSON.stringify(project.id)})`, 'project');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  stage = 'select agent';
  await click('#workspace-agents');
  await until(`Array.from(document.querySelectorAll('.personal-agent-card')).some(e=>e.textContent.includes('Memory assistant'))`, 'agent');
  await read(`Array.from(document.querySelectorAll('.personal-agent-card')).find(e=>e.textContent.includes('Memory assistant')).click()`);
  await until(`document.querySelector('#personal-agent-memory-content')`, 'memory editor');
  assert.equal(await read(`document.querySelector('[aria-labelledby="personal-agent-memory-title"] input[type=checkbox]').checked`), false);
  stage = 'save local';
  await fill('#personal-agent-memory-content', 'Local fixture note'); await click('[aria-labelledby="personal-agent-memory-title"] button[type=submit]');
  await until(`document.querySelector('[aria-label="Agent memory notes"]')?.textContent.includes('Local fixture note')`, 'local note');
  stage = 'save cloud';
  await fill('#personal-agent-memory-content', 'Cloud fixture note');
  await click('[aria-labelledby="personal-agent-memory-title"] input[type=checkbox]');
  await click('[aria-labelledby="personal-agent-memory-title"] button[type=submit]');
  await until(`document.querySelector('[aria-label="Agent memory notes"]')?.textContent.includes('Cloud fixture note')`, 'cloud note');
  assert.deepEqual(personalAgentMemoryContext(store.db, project.id, task.id, 'cloud-assisted'), ['Cloud fixture note']);
  assert.deepEqual(new Set(personalAgentMemoryContext(store.db, project.id, task.id, 'local-only')), new Set(['Local fixture note', 'Cloud fixture note']));
  stage = 'isolation and delete';
  await read(`Array.from(document.querySelectorAll('.personal-agent-card')).find(e=>e.textContent.includes('Other assistant')).click()`);
  await until(`document.querySelector('#agent-profile-title')?.textContent === 'Other assistant' && document.querySelector('[aria-labelledby="personal-agent-memory-title"]')?.textContent.includes('No notes saved')`, 'separate empty memory');
  await read(`Array.from(document.querySelectorAll('.personal-agent-card')).find(e=>e.textContent.includes('Memory assistant')).click()`);
  await until(`document.querySelector('[aria-label="Agent memory notes"]')?.textContent.includes('Local fixture note')`, 'restored notes');
  await read(`Array.from(document.querySelectorAll('[aria-label="Agent memory notes"] li')).find(e=>e.textContent.includes('Local fixture note')).querySelector('button').click()`);
  await read(`Array.from(document.querySelectorAll('[aria-label="Agent memory notes"] button')).find(e=>e.textContent.trim()==='Confirm delete').click()`);
  await until(`!document.querySelector('[aria-label="Agent memory notes"]')?.textContent.includes('Local fixture note')`, 'deleted note');
  assert.equal(permitted.size, 0);
  console.log(`Production personal-agent memory UI smoke passed (${browser.browserProduct}). Local/cloud consent, isolation and deletion verified with real SQLite. No model inference.`);
} catch (error) { failure = new Error(`Agent memory smoke failed at ${stage}: ${error instanceof Error ? error.message : 'unknown'}`, { cause: error }); }
finally {
  const errors = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { server.closeAllConnections(); const local = server; await new Promise((ok, fail) => local.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
