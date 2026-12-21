import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Store } from '../dist/storage.js';
import { RemoteResearchStore } from '../dist/remote-research-store.js';
import { terminateWindowsProfileProcesses } from '../dist/cdp.js';
import { cleanupSmokeBrowser } from '../web/scripts/smoke-browser-cleanup.mjs';

// Run after building the server and web client. The saved source is seeded locally without fetching it.
const token = randomBytes(32).toString('hex');
const temporary = mkdtempSync(join(tmpdir(), 'echa-recheck-cdp-'));
const profile = join(temporary, 'browser-profile');
mkdirSync(profile);
const workspace = join(temporary, 'workspaces');
mkdirSync(workspace);
let backend, browser, cdp, browserExecutable;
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
  const apiPort = await freePort(), debugPort = await freePort();
  const origin = `http://127.0.0.1:${apiPort}`;
  // Do not inherit other ECHA configuration or credentials into the test server.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('ECHA_')));
  Object.assign(env, {
    ECHA_API_TOKEN: token, ECHA_DB_PATH: join(temporary, 'echa.db'), ECHA_PORT: String(apiPort),
    ECHA_WORKSPACE_ROOT: workspace, TEMP: temporary, TMP: temporary,
    ECHA_OLLAMA_URL: 'http://127.0.0.1:1/v1', ECHA_OMNIROUTE_URL: 'http://127.0.0.1:1/v1',
    ECHA_FREELLMAPI_URL: 'http://127.0.0.1:1/v1'
  });
  backend = spawn(process.execPath, ['dist/main.js'], { cwd: resolve('.'), env, stdio: 'ignore', windowsHide: true });
  await waitFor(async () => {
    if (backend.exitCode !== null) throw new Error('Backend exited');
    return (await fetch(origin + '/health')).ok;
  }, 'production server', 60000);
  const projectResponse = await fetch(origin + '/v1/projects', { method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Research recheck project' }) });
  assert.equal(projectResponse.status, 201, 'Create an isolated project through the authenticated API');
  const project = await projectResponse.json();
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  const store = new Store(join(temporary, 'echa.db'));
  const text = 'Saved reference passage.';
  try { new RemoteResearchStore(store).save(project.id, { url: 'https://nodejs.org/reference', title: 'Reference fixture',
    text, excerpts: [text], sha256: createHash('sha256').update(text).digest('hex'), fetchedAt: new Date().toISOString(),
    modifiedAt: null, publishedAt: null, publicationBasis: 'unknown' }, 0); } finally { store.close(); }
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
  await evaluate(`document.querySelector('#workspace-projects').click()`);
  await selector('[aria-label="Saved remote research sources"]');
  // Control only the remote recheck response. Everything else uses the real
  // production server and the isolated SQLite source seeded above.
  const savedHash = createHash('sha256').update(text).digest('hex');
  await evaluate(`(() => { const original = window.fetch.bind(window); window.__rechecks = 0; window.__mismatch = false;
    window.fetch = (input, init) => {
      const match = String(input).match(/\\/sources\\/([^/]+)\\/recheck(?:\\?|$)/);
      if (!match) return original(input, init);
      window.__rechecks++;
      return Promise.resolve(new Response(JSON.stringify({ sourceId: window.__mismatch ? 'other-source' : match[1],
        sha256: ${JSON.stringify(savedHash)}, observedSha256: ${JSON.stringify(savedHash)}, status: 'unchanged',
        checkedAt: new Date().toISOString(), metadataChanges: [] }), { status: 200, headers: { 'content-type': 'application/json' } }));
    }; })()`);
  await button('Check source freshness'); await selector('[aria-label="Confirm source freshness check"]');
  assert.equal(await evaluate(`document.activeElement?.textContent.trim()`), 'Confirm freshness check', 'Focus moves to confirmation');
  assert.equal(await evaluate('window.__rechecks'), 0);
  await button('Cancel review');
  await waitFor(() => evaluate(`!document.querySelector('[aria-label="Confirm source freshness check"]')`), 'review cancellation');
  assert.equal(await evaluate(`document.activeElement?.textContent.trim()`), 'Check source freshness', 'Focus returns to the trigger');
  assert.equal(await evaluate('window.__rechecks'), 0);
  assert.match(await evaluate(`document.querySelector('[aria-label="Saved remote research sources"]').textContent`), /Reference fixture/);
  await button('Check source freshness'); await button('Confirm freshness check');
  await waitFor(() => evaluate(`document.body.innerText.includes('Current content matches the saved snapshot.')`), 'valid recheck result');
  assert.equal(await evaluate(`document.activeElement?.getAttribute('role')`), 'status', 'Result receives focus');
  assert.equal(await evaluate('window.__rechecks'), 1);
  await evaluate('window.__mismatch = true');
  await button('Check source freshness'); await button('Confirm freshness check');
  await waitFor(() => evaluate(`document.body.innerText.includes('The source could not be checked.')`), 'mismatched response rejection');
  assert.equal(await evaluate(`document.activeElement?.getAttribute('role')`), 'alert', 'Error receives focus');
  assert.equal(await evaluate('window.__rechecks'), 2);
  assert.equal(await evaluate(`document.body.innerText.includes('Current content matches the saved snapshot.')`), false);
  console.log('Production CDP research freshness review passed consent, focus, cancellation and controlled response binding checks.');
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
    if (temporary.startsWith(join(tmpdir(), 'echa-recheck-cdp-'))) {
      try { rmSync(temporary, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }); }
      catch { console.warn('Could not remove the isolated smoke temporary directory.'); }
    }
  }
}
