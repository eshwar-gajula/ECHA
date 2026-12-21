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

// Run after building the server and web client. All MCP traffic stays on loopback.
const uri = 'memory://project/guide';
const token = randomBytes(32).toString('hex');
const calls = [];
let notifications;
const temporary = mkdtempSync(join(tmpdir(), 'echa-mcp-subscription-cdp-'));
const profile = join(temporary, 'browser-profile');
mkdirSync(profile);
let backend, browser, cdp, browserExecutable;
const fixture = httpServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/mcp') {
      res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(': ready\n\n'); notifications = res; return;
    }
    if (req.method === 'DELETE') { res.writeHead(204).end(); return; }
    if (req.method !== 'POST' || req.url !== '/mcp') { res.writeHead(404).end(); return; }
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > 65536) throw new Error('request too large'); }
    const message = JSON.parse(body);
    calls.push({ method: message.method, params: message.params });
    if (message.id === undefined) { res.writeHead(202).end(); return; }
    let result;
    switch (message.method) {
      case 'initialize': result = { protocolVersion: '2025-11-25', capabilities: { resources: { subscribe: true }, prompts: {} } }; break;
      case 'resources/list': result = { resources: [
        { uri, name: 'Guide', description: 'Loopback guide' },
        { uri: 'memory://project/private', name: 'Private' }
      ] }; break;
      case 'prompts/list': result = { prompts: [
        { name: 'review', description: 'Review a topic', arguments: [{ name: 'topic', required: true }] },
        { name: 'private' }
      ] }; break;
      case 'resources/subscribe':
      case 'resources/unsubscribe': result = {}; break;
      case 'resources/read': result = { contents: [{ uri: message.params.uri, text: 'MCP guide fixture content' }] }; break;
      case 'prompts/get': result = { messages: [{ role: 'user', content: {
        type: 'text', text: 'Review ' + message.params.arguments.topic
      } }] }; break;
      default: throw new Error('unexpected MCP method');
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
  } catch {
    res.writeHead(400).end();
  }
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
  // Do not inherit other ECHA configuration or credentials into the test server.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('ECHA_')));
  Object.assign(env, {
    ECHA_API_TOKEN: token, ECHA_DB_PATH: join(temporary, 'echa.db'), ECHA_PORT: String(apiPort),
    ECHA_WORKSPACE_ROOT: join(temporary, 'workspaces'), TEMP: temporary, TMP: temporary,
    ECHA_OLLAMA_URL: 'http://127.0.0.1:1/v1', ECHA_OMNIROUTE_URL: 'http://127.0.0.1:1/v1',
    ECHA_FREELLMAPI_URL: 'http://127.0.0.1:1/v1',
    ECHA_MCP_TRANSPORT: 'http', ECHA_MCP_URL: `http://127.0.0.1:${address.port}/mcp`,
    ECHA_MCP_ALLOWED_RESOURCES: uri, ECHA_MCP_ALLOWED_PROMPTS: 'review'
  });
  backend = spawn(process.execPath, ['dist/main.js'], { cwd: resolve('.'), env, stdio: 'ignore', windowsHide: true });
  await waitFor(async () => {
    if (backend.exitCode !== null) throw new Error('Backend exited');
    return (await fetch(origin + '/health')).ok;
  }, 'production server', 60000);
  const projectResponse = await fetch(origin + '/v1/projects', { method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'MCP smoke project' }) });
  assert.equal(projectResponse.status, 201, 'Create an isolated project through the authenticated API');
  const project = await projectResponse.json();
  const browserPath = process.env.ECHA_CDP_BROWSER_PATH || [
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
    await click(value);
    await cdp.send('Input.insertText', { text });
  }
  async function button(label) {
    await waitFor(() => evaluate(`[...document.querySelectorAll('button')].some(e => e.textContent.trim() === ${JSON.stringify(label)})`), label);
    const value = await evaluate(`(() => {
      const b = [...document.querySelectorAll('button')].find(e => e.textContent.trim() === ${JSON.stringify(label)});
      if (!b) return false;
      b.setAttribute('data-smoke-target','true'); return true;
    })()`);
    assert.equal(value, true, 'Missing button ' + label);
    await click('[data-smoke-target="true"]');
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
  await evaluate(`document.querySelector('#workspace-apps').click()`); await selector('#mcp-content-title');
  assert.equal(calls.length, 0, 'Opening Apps must not contact the MCP server');
  await button('Load MCP content');
  await selector('#mcp-watch-resource');
  assert.equal(calls.some(call => call.method === 'resources/subscribe'), false, 'Watching must be explicit');
  await evaluate(`(() => {
    const e = document.querySelector('#mcp-watch-resource');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(uri)});
    e.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  await button('Watch resource');
  await waitFor(() => evaluate(`document.querySelector('#mcp-watch-title')?.parentElement.textContent.includes('Watching resource.')`), 'connected watch');
  assert.equal(calls.filter(call => call.method === 'resources/subscribe').length, 1);
  assert.ok(notifications);
  notifications.write('data: ' + JSON.stringify({ jsonrpc: '2.0', method: 'notifications/resources/updated', params: { uri } }) + '\n\n');
  await waitFor(() => evaluate(`document.querySelector('#mcp-watch-title')?.parentElement.textContent.includes('Updates received 1.')`), 'resource update');
  await button('Read latest Guide');
  await selector('[aria-label="MCP content result"]');
  assert.match(await evaluate(`document.querySelector('[aria-label="MCP content result"]').textContent`), /MCP guide fixture content/);
  await button('Close result');
  await button('Stop watching');
  await waitFor(() => calls.some(call => call.method === 'resources/unsubscribe'), 'upstream unsubscribe');
  await waitFor(() => evaluate(`document.querySelector('#mcp-watch-title')?.parentElement.textContent.includes('Resource watch stopped.')`), 'stopped watch');
  await button('Watch resource');
  await waitFor(() => evaluate(`document.querySelector('#mcp-watch-title')?.parentElement.textContent.includes('Watching resource.')`), 'second watch');
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const policyResponse = await fetch(origin + `/v1/projects/${project.id}/privacy`, { headers });
  const policy = await policyResponse.json();
  const revoked = await fetch(origin + `/v1/projects/${project.id}/privacy`, { method: 'PUT', headers,
    body: JSON.stringify({ revision: policy.revision, privacy: 'local-only' }) });
  assert.equal(revoked.status, 200);
  await waitFor(() => evaluate(`document.querySelector('#mcp-watch-title')?.parentElement.textContent.includes('Resource watch ended.')`), 'revoked watch');
  assert.equal(calls.filter(call => call.method === 'resources/unsubscribe').length, 1, 'Revocation must not send another remote request');
  console.log('Production CDP MCP subscription passed explicit watch, real loopback notification, read latest, stop, and privacy revocation.');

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
    // Only remove the unique directory created by this process.
    if (temporary.startsWith(join(tmpdir(), 'echa-mcp-subscription-cdp-'))) {
      try { rmSync(temporary, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }); }
      catch { console.warn('Could not remove the isolated smoke temporary directory.'); }
    }
  }
}
