import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { createServer as httpServer } from 'node:http';
import { createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { terminateWindowsProfileProcesses } from '../dist/cdp.js';
import { cleanupSmokeBrowser } from '../web/scripts/smoke-browser-cleanup.mjs';

// Run after building the server and web client. The model fixture stays on loopback.
const token = randomBytes(32).toString('hex');
const temporary = mkdtempSync(join(tmpdir(), 'echa-memory-cdp-'));
const profile = join(temporary, 'browser-profile');
mkdirSync(profile);
const workspace = join(temporary, 'workspaces');
mkdirSync(workspace);
let backend, browser, cdp, browserExecutable;
const requests = [];
const provider = httpServer(async (req, res) => {
  res.setHeader('content-type', 'application/json');
  if (req.method === 'GET' && req.url === '/v1/models') {
    res.end(JSON.stringify({ data: [{ id: 'echa-memory-fixture', object: 'model', capabilities: ['chat'] }] })); return;
  }
  if (req.method === 'POST' && req.url === '/api/show') {
    res.end(JSON.stringify({ capabilities: ['completion'] })); return;
  }
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404).end(); return; }
  let data = ''; for await (const chunk of req) data += chunk;
  const body = JSON.parse(data); requests.push(body);
  const content = 'Local fixture response.';
  if (body.stream) {
    res.setHeader('content-type', 'text/event-stream');
    res.end('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { role: 'assistant', content } }] }) + '\n\ndata: [DONE]\n\n');
  } else res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] }));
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
  provider.listen(0, '127.0.0.1'); await once(provider, 'listening');
  const providerAddress = provider.address(); assert.ok(providerAddress && typeof providerAddress !== 'string');
  const apiPort = await freePort(), debugPort = await freePort();
  const origin = `http://127.0.0.1:${apiPort}`;
  // Do not inherit other ECHA configuration or credentials into the test server.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('ECHA_')));
  Object.assign(env, {
    ECHA_API_TOKEN: token, ECHA_DB_PATH: join(temporary, 'echa.db'), ECHA_PORT: String(apiPort),
    ECHA_WORKSPACE_ROOT: workspace, TEMP: temporary, TMP: temporary,
    ECHA_OLLAMA_URL: `http://127.0.0.1:${providerAddress.port}/v1`, ECHA_OMNIROUTE_URL: 'http://127.0.0.1:1/v1',
    ECHA_FREELLMAPI_URL: 'http://127.0.0.1:1/v1'
  });
  backend = spawn(process.execPath, ['dist/main.js'], { cwd: resolve('.'), env, stdio: 'ignore', windowsHide: true });
  await waitFor(async () => {
    if (backend.exitCode !== null) throw new Error('Backend exited');
    return (await fetch(origin + '/health')).ok;
  }, 'production server', 60000);
  const projectResponse = await fetch(origin + '/v1/projects', { method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Knowledge smoke project' }) });
  assert.equal(projectResponse.status, 201, 'Create an isolated project through the authenticated API');
  const project = await projectResponse.json();
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  async function addMemory(content) {
    const response = await fetch(origin + '/v1/projects/' + project.id + '/memories', {
      method: 'POST', headers, body: JSON.stringify({ content })
    });
    assert.equal(response.status, 201);
  }
  await addMemory('The zephyr spectrometer calibration code is AZURE42.');
  for (let i = 0; i < 105; i++) await addMemory('Routine shipping note ' + i);
  const otherResponse = await fetch(origin + '/v1/projects', { method: 'POST', headers, body: JSON.stringify({ name: 'Other project' }) });
  const other = await otherResponse.json();
  const foreign = await fetch(origin + '/v1/projects/' + other.id + '/memories', { method: 'POST', headers,
    body: JSON.stringify({ content: 'The zephyr spectrometer private code is FOREIGN99.' }) });
  assert.equal(foreign.status, 201);
  const browserPath = process.env.ECHA_CDP_BROWSER_PATH || [
    join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
  ].find(existsSync);
  if (!browserPath || !existsSync(browserPath)) throw new Error('Set ECHA_CDP_BROWSER_PATH to Chrome or Edge');
  browserExecutable = realpathSync(browserPath);
  browser = spawn(browserExecutable, ['--headless=new', '--disable-gpu', '--no-first-run',
    '--no-default-browser-check', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, origin],
  { cwd: temporary, stdio: 'ignore', windowsHide: true });
  const target = await waitFor(async () => {
    const pages = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
    return pages.find(page => page.type === 'page' && page.webSocketDebuggerUrl);
  }, 'browser target');
  cdp = await connectCdp(target.webSocketDebuggerUrl);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  async function evaluate(expression) {
    const response = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (response.exceptionDetails) throw new Error('Page evaluation failed');
    return response.result.value;
  }
  async function selector(value) {
    try { await waitFor(() => evaluate(`Boolean(document.querySelector(${JSON.stringify(value)}))`), value); }
    catch (error) {
      const state = await evaluate(`({view:document.querySelector('.app-shell')?.dataset.primaryView,
        project:document.querySelector('#project-context-select')?.value, text:document.body.innerText.slice(0,700)})`);
      throw new Error(error.message + ' ' + JSON.stringify(state));
    }
  }
  async function click(value) {
    await selector(value);
    const point = await evaluate(`(() => {
      const e = document.querySelector(${JSON.stringify(value)});
      e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.y+r.height/2};
    })()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  }
  async function type(value, text) {
    await selector(value);
    await evaluate(`(() => {
      const e = document.querySelector(${JSON.stringify(value)});
      e.focus(); Object.getOwnPropertyDescriptor(e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(text)});
      e.dispatchEvent(new Event('input', {bubbles:true}));
    })()`);
  }
  async function button(label) {
    await waitFor(() => evaluate(`[...document.querySelectorAll('button')].some(e => e.textContent.trim() === ${JSON.stringify(label)})`), label);
    const value = await evaluate(`(() => {
      const b = [...document.querySelectorAll('button')].find(e => e.textContent.trim() === ${JSON.stringify(label)});
      if (!b) return false;
      b.setAttribute('data-smoke-target','true'); return true;
    })()`);
    assert.equal(value, true, 'Missing button ' + label);
    await evaluate(`document.querySelector('[data-smoke-target="true"]').click()`);
    await evaluate(`document.querySelector('[data-smoke-target]')?.removeAttribute('data-smoke-target')`);
  }
  await selector('#api-token'); await type('#api-token', token); await click('.unlock-card .primary-button');
  await selector('.sidebar');
  await selector('#project-context-select');
  await waitFor(() => evaluate(`Boolean(document.querySelector('#project-context-select option[value="${project.id}"]'))`), 'project option');
  await evaluate(`(() => {
    const e = document.querySelector('#project-context-select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(project.id)});
    e.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  await evaluate(`document.querySelector('#workspace-chat').click()`); await selector('#message-draft');
  await waitFor(() => evaluate(`!document.querySelector('#message-draft').disabled`), 'chat enabled');
  await type('#message-draft', 'What is the zephyr spectrometer calibration code?');
  await evaluate(`document.querySelector('button[aria-label="Send message"]').click()`);
  await waitFor(() => requests.length > 0, 'local fixture inference');
  const context = JSON.stringify(requests[0].messages);
  assert.match(context, /AZURE42/); assert.doesNotMatch(context, /FOREIGN99|Routine shipping note/);
  await waitFor(() => evaluate(`document.body.textContent.includes('Local fixture response.')`), 'assistant response');
  console.log('Production CDP memory FTS recalled an older project note past 105 newer notes, with foreign and unrelated notes excluded.');
} finally {
  try {
    if (browserExecutable) await cleanupSmokeBrowser({ child: browser, profile, executable: browserExecutable,
      terminateProfile: terminateWindowsProfileProcesses, closeBrowser: async () => cdp?.close() });
  } finally {
    if (backend && backend.exitCode === null) {
      backend.kill();
      await Promise.race([once(backend, 'exit').catch(() => {}), new Promise(resolve => setTimeout(resolve, 5000))]);
    }
    // Only remove the unique directory created by this process.
    provider.close();
    if (temporary.startsWith(join(tmpdir(), 'echa-memory-cdp-'))) {
      try { rmSync(temporary, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }); }
      catch { console.warn('Could not remove the isolated smoke temporary directory.'); }
    }
  }
}
