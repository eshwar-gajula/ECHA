import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer as httpServer } from 'node:http';
import { createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { terminateWindowsProfileProcesses } from '../dist/cdp.js';
import { cleanupSmokeBrowser } from '../web/scripts/smoke-browser-cleanup.mjs';

// Run after building the production server and web client. The model is a
// loopback test fixture and does not establish production inference support.
const token = randomBytes(32).toString('hex');
const temporary = mkdtempSync(join(tmpdir(), 'echa-diagnostic-task-cdp-'));
const profile = join(temporary, 'browser-profile');
mkdirSync(profile);
let backend, browser, cdp, browserExecutable, inferenceCalls = 0;
const fixture = httpServer(async (req, res) => {
  try {
    let result;
    if (req.method === 'GET' && req.url === '/v1/models') {
      result = { data: [{ id: 'fixture-model', capabilities: ['chat', 'tools'] }] };
    } else if (req.method === 'POST' && req.url === '/api/show') {
      result = { capabilities: ['completion', 'tools'] };
    } else if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      let body = '';
      for await (const chunk of req) { body += chunk; if (body.length > 1_048_576) throw new Error('Request too large'); }
      const input = JSON.parse(body);
      assert.equal(input.model, 'fixture-model');
      inferenceCalls++;
      result = { choices: [{ message: { tool_calls: [{ type: 'function', function: {
        name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'Private fixture observation' })
      } }] } }] };
    } else { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
  } catch { res.writeHead(400).end(); }
});

async function waitFor(work, description, timeout = 30000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { const value = await work(); if (value) return value; } catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`Timed out waiting for ${description}${last ? ': ' + last.message : ''}`);
}

async function freePort() {
  const server = netServer();
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise(resolve => server.close(resolve));
  return address.port;
}

async function connectCdp(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let next = 0;
  const pending = new Map();
  socket.addEventListener('message', event => {
    const message = JSON.parse(String(event.data));
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id); clearTimeout(item.timer);
    if (message.error) item.reject(new Error(message.error.message)); else item.resolve(message.result);
  });
  socket.addEventListener('close', () => {
    for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error('CDP disconnected')); }
    pending.clear();
  });
  return {
    send(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++next;
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(method + ' timed out')); }, 10000);
        pending.set(id, { resolve, reject, timer });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    close() { socket.close(); }
  };
}

try {
  fixture.listen(0, '127.0.0.1'); await once(fixture, 'listening');
  const address = fixture.address();
  assert.ok(address && typeof address !== 'string');
  const apiPort = await freePort(), debugPort = await freePort();
  const origin = `http://127.0.0.1:${apiPort}`;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('ECHA_')));
  Object.assign(env, {
    ECHA_API_TOKEN: token, ECHA_DB_PATH: join(temporary, 'echa.db'), ECHA_PORT: String(apiPort),
    ECHA_WORKSPACE_ROOT: join(temporary, 'workspaces'), TEMP: temporary, TMP: temporary,
    ECHA_OLLAMA_URL: `http://127.0.0.1:${address.port}/v1`,
    ECHA_OMNIROUTE_URL: 'http://127.0.0.1:1/v1', ECHA_FREELLMAPI_URL: 'http://127.0.0.1:1/v1'
  });
  backend = spawn(process.execPath, ['dist/main.js'], { cwd: resolve('.'), env, stdio: 'ignore', windowsHide: true });
  await waitFor(async () => {
    if (backend.exitCode !== null) throw new Error('Backend exited');
    return (await fetch(origin + '/health')).ok;
  }, 'production server', 60000);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  async function api(path, method = 'GET', body) {
    const response = await fetch(origin + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    assert.ok(response.ok, `${method} ${path} returned ${response.status}`);
    return response.json();
  }
  const project = await api('/v1/projects', 'POST', { name: 'Diagnostics smoke' });
  const other = await api('/v1/projects', 'POST', { name: 'Other smoke project' });
  const task = await api(`/v1/projects/${project.id}/tasks`, 'POST', { objective: 'Private fixture task' });
  const taskPath = `/v1/projects/${project.id}/tasks/${task.id}/diagnostics`;
  assert.equal((await fetch(origin + taskPath, { headers })).status, 404, 'Collection starts off');

  const browserPath = process.env.ECHA_CDP_BROWSER_PATH || [
    join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
  ].find(existsSync);
  if (!browserPath || !existsSync(browserPath)) throw new Error('Set ECHA_CDP_BROWSER_PATH to Chrome or Edge');
  browserExecutable = realpathSync(browserPath);
  browser = spawn(browserExecutable, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, origin], { cwd: temporary, stdio: 'ignore', windowsHide: true });
  const target = await waitFor(async () => {
    const pages = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
    return pages.find(page => page.type === 'page' && page.webSocketDebuggerUrl);
  }, 'browser target');
  cdp = await connectCdp(target.webSocketDebuggerUrl);
  async function evaluate(expression) {
    const response = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (response.exceptionDetails) throw new Error('Page evaluation failed');
    return response.result.value;
  }
  async function selector(value) {
    await waitFor(() => evaluate(`Boolean(document.querySelector(${JSON.stringify(value)}))`), value);
  }
  async function click(value) {
    await selector(value);
    const point = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(value)}); e.scrollIntoView({block:'center'}); const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  }
  async function button(label) {
    await waitFor(() => evaluate(`[...document.querySelectorAll('button')].some(e=>e.textContent.trim()===${JSON.stringify(label)})`), label);
    await evaluate(`(() => { const e=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(label)}); if (!e || e.disabled) throw new Error('Button unavailable'); e.focus(); e.click(); })()`);
  }
  await click('#api-token'); await cdp.send('Input.insertText', { text: token }); await click('.unlock-card .primary-button');
  await selector('#project-context-select');
  async function select(selector, value) {
    await waitFor(() => evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}) && [...document.querySelector(${JSON.stringify(selector)}).options].some(o=>o.value===${JSON.stringify(value)}))`), 'select option');
    await evaluate(`(() => { const e=document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(value)}); e.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  }
  await select('#project-context-select', project.id);
  await click('#workspace-settings'); await selector('#diagnostics-heading');
  await button('Enable local collection');
  await waitFor(async () => (await api('/v1/system/diagnostics')).enabled, 'collection enabled');
  const result = await api(`/v1/projects/${project.id}/tasks/run-next`, 'POST', { privacy: 'local-only', taskId: task.id });
  assert.equal(result.task?.state ?? result.state, 'verifying');
  assert.ok(inferenceCalls > 0, 'The loopback model received a real HTTP inference request');
  assert.equal((await fetch(origin + taskPath)).status, 401);
  assert.equal((await fetch(origin + `/v1/projects/${other.id}/tasks/${task.id}/diagnostics`, { headers })).status, 404);
  const expected = await api(taskPath);
  assert.ok(expected.events.some(event => event.operation === 'tool.execute'));
  assert.ok(expected.events.some(event => event.operation === 'task.run'));
  assert.ok(!JSON.stringify(expected).includes(task.id) && !JSON.stringify(expected).includes(project.id));
  assert.doesNotMatch(JSON.stringify(expected), /Private fixture/);
  await selector('#diagnostic-task-select');
  await select('#diagnostic-task-select', task.id);
  await selector('[aria-label="Task diagnostic events"] li');
  assert.match(await evaluate(`document.querySelector('[aria-label="Task diagnostic events"]').textContent`), /task.run/);
  const directory = join(temporary, 'downloads'); mkdirSync(directory);
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory, eventsEnabled: true });
  await button('Download task diagnostics JSON');
  const filename = join(directory, 'echa-task-diagnostics.json');
  await waitFor(() => existsSync(filename), 'task diagnostics download');
  assert.deepEqual(JSON.parse(readFileSync(filename, 'utf8')), expected);
  await button('Refresh diagnostics');
  await waitFor(() => evaluate(`[...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='Clear events' && !e.disabled)`), 'clear enabled');
  await button('Clear events');
  await waitFor(async () => (await fetch(origin + taskPath, { headers })).status === 404, 'diagnostic clear');
  await button('Disable collection');
  console.log('Production CDP task diagnostics passed: authenticated project scope, loopback model fixture, task selection, redacted JSON download and clear.');
} finally {
  try {
    if (browserExecutable) await cleanupSmokeBrowser({ child: browser, profile, executable: browserExecutable,
      terminateProfile: terminateWindowsProfileProcesses, closeBrowser: async () => cdp?.close() });
  } finally {
    if (backend && backend.exitCode === null) {
      backend.kill();
      await Promise.race([once(backend, 'exit').catch(() => {}), new Promise(resolve => setTimeout(resolve, 5000))]);
    }
    fixture.close();
    if (temporary.startsWith(join(tmpdir(), 'echa-diagnostic-task-cdp-'))) {
      try { rmSync(temporary, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }); }
      catch { console.warn('Could not remove the isolated smoke temporary directory.'); }
    }
  }
}
