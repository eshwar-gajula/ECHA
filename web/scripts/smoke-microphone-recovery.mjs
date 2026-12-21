import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Store } from '../../dist/storage.js';
import { terminateWindowsProfileProcesses } from '../../dist/cdp.js';
import { cleanupSmokeBrowser } from './smoke-browser-cleanup.mjs';

if (process.platform !== 'win32') throw new Error('This smoke requires Windows native workspace support.');
const root = resolve(import.meta.dirname, '../..');
const temp = mkdtempSync(join(tmpdir(), 'echa-microphone-recovery-smoke-'));
const workspace = join(temp, 'workspaces'), profile = join(temp, 'browser-profile');
mkdirSync(workspace); mkdirSync(profile);
const token = randomBytes(32).toString('hex'), children = [];
let browser, executable, socket, provider;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function wait(check, label, timeout = 30_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { try { const value = await check(); if (value) return value; } catch {} await delay(150); }
  throw new Error(`Timed out waiting for ${label}`);
}
async function port() {
  const server = createServer(); await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const value = server.address().port; await new Promise(resolve => server.close(resolve)); return value;
}
function start(command, args, env = {}) {
  const inherited = args[0] === 'dist/main.js' ? Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    ['PATH', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)'].includes(key.toUpperCase()))) : process.env;
  const child = spawn(command, args, { cwd: root, env: { ...inherited, ...env }, windowsHide: true, stdio: 'ignore' });
  children.push(child); return child;
}
async function connect(url) {
  const ws = new WebSocket(url); await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0; const pending = new Map();
  ws.onmessage = event => { const data = JSON.parse(event.data); if (!data.id) return;
    const item = pending.get(data.id); if (!item) return; pending.delete(data.id); clearTimeout(item.timer);
    if (data.error) item.reject(new Error(data.error.message)); else item.resolve(data.result); };
  ws.onclose = () => { for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error('CDP disconnected')); } pending.clear(); };
  return { close: () => ws.close(), send: (method, params = {}) => new Promise((resolve, reject) => {
    const key = ++id; const timer = setTimeout(() => { pending.delete(key); reject(new Error('CDP timeout')); }, 15_000);
    pending.set(key, { resolve, reject, timer }); ws.send(JSON.stringify({ id: key, method, params }));
  }) };
}
try {
  const dbPath = join(temp, 'echa.db'), store = new Store(dbPath);
  try {
    const project = store.createProject('Microphone recovery fixture');
    store.createConversation(project.id, 'Microphone recovery conversation');
  } finally { store.close(); }
  provider = createHttpServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    if (request.method === 'GET' && request.url === '/v1/models') response.end(JSON.stringify({ data: [{ id: 'fixture-local', object: 'model' }] }));
    else if (request.method === 'POST' && request.url === '/api/show') response.end(JSON.stringify({ capabilities: ['completion'] }));
    else { response.writeHead(404); response.end('{}'); }
  });
  await new Promise((resolve, reject) => provider.once('error', reject).listen(0, '127.0.0.1', resolve));
  const apiPort = await port(), cdpPort = await port(), origin = `http://127.0.0.1:${apiPort}`;
  start(process.execPath, ['dist/main.js'], { ECHA_API_TOKEN: token, ECHA_DB_PATH: dbPath, ECHA_PORT: String(apiPort),
    ECHA_WORKSPACE_ROOT: workspace, ECHA_OLLAMA_URL: `http://127.0.0.1:${provider.address().port}/v1`, TEMP: temp, TMP: temp });
  await wait(async () => (await fetch(origin + '/health')).ok, 'API startup');
  const candidate = process.env.ECHA_CDP_BROWSER_PATH || [join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
    join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Google/Chrome/Application/chrome.exe')].find(existsSync);
  if (!candidate) throw new Error('Set ECHA_CDP_BROWSER_PATH to an installed Chromium executable.');
  executable = realpathSync(candidate);
  browser = start(executable, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`, origin]);
  const page = await wait(async () => (await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json()).find(p => p.type === 'page'), 'CDP page');
  socket = await connect(page.webSocketDebuggerUrl); await socket.send('Runtime.enable'); await socket.send('DOM.enable');
  const evaluate = async expression => { const result = await socket.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error('Page evaluation failed'); return result.result.value; };
  const select = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = async selector => { await wait(() => evaluate(`Boolean(${select(selector)})`), selector); await evaluate(`${select(selector)}.click()`); };
  await wait(() => evaluate(`Boolean(${select('#api-token')})`), 'unlock form');
  await evaluate(`(() => { const el = ${select('#api-token')}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(token)}); el.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await click('.unlock-card .primary-button');
  await wait(() => evaluate(`Boolean(${select('#workspace-chat')})`), 'conversation navigation');
  await evaluate(`${select('#workspace-chat')}.click()`);
  await wait(() => evaluate(`Boolean(Array.from(document.querySelectorAll('.conversation-item')).find(el => el.textContent.includes('Microphone recovery conversation')))`), 'fixture conversation');
  await evaluate(`Array.from(document.querySelectorAll('.conversation-item')).find(el => el.textContent.includes('Microphone recovery conversation'))?.click()`);
  await wait(() => evaluate(`Boolean(${select('.push-to-talk-button:not(:disabled)')})`), 'enabled voice control', 60_000);
  await socket.send('Page.bringToFront'); await socket.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await evaluate(`(() => {
    const devices = navigator.mediaDevices;
    window.__fixtureMics = [{kind:'audioinput', deviceId:'desk', label:'Desk mic'}]; window.__micRequests = 0;
    devices.enumerateDevices = async () => window.__fixtureMics;
    devices.getUserMedia = async () => { window.__micRequests++; throw new DOMException('Fixture denied', 'NotAllowedError'); };
  })()`);
  await evaluate(`Array.from(document.querySelectorAll('summary')).find(el => el.textContent.trim() === 'Microphone settings')?.click()`);
  const mic = '#voice-microphone', button = '.push-to-talk-button';
  await wait(() => evaluate(`Boolean(${select(`${mic} option[value="device:desk"]`)})`), 'fixture microphone');
  await evaluate(`(() => { const el = ${select(mic)}; el.value = 'device:desk'; el.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  await wait(() => evaluate(`${select(mic)}.value === 'device:desk'`), 'selected device');
  await evaluate(`(() => { window.__fixtureMics = []; navigator.mediaDevices.dispatchEvent(new Event('devicechange')); })()`);
  await wait(() => evaluate(`${select(mic)}.value === '' && document.querySelector('.voice-device-settings')?.textContent.includes('removed')`), 'removed device');
  await evaluate(`${select(button)}.click()`);
  await wait(() => evaluate(`document.activeElement?.id === 'voice-microphone'`), 'recovery focus', 5000).catch(async error => {
    throw new Error(`${error.message}; ${await evaluate(`JSON.stringify({active:document.activeElement?.outerHTML.slice(0,200), button:${select(button)}?.outerHTML, status:document.querySelector('.push-to-talk-status')?.textContent, select:${select(mic)}?.outerHTML})`)}`);
  });
  assert.equal(await evaluate('window.__micRequests'), 0, 'No alternate microphone is opened without a choice');
  await evaluate(`(() => { const el = ${select(mic)}; el.value = 'default'; el.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  await wait(() => evaluate(`${select(mic)}.value === 'default'`), 'explicit default selection');
  await evaluate(`${select(button)}.click()`);
  await wait(() => evaluate('window.__micRequests === 1'), 'explicit microphone request');
  console.log('Production microphone recovery CDP passed: injected device removal, no silent fallback, focused settings and explicit default selection. No physical microphone tested.');
} finally {
  socket?.close();
  if (browser && executable) await cleanupSmokeBrowser({ child: browser, profile, executable, terminateProfile: terminateWindowsProfileProcesses });
  for (const child of children) if (child !== browser && child.exitCode === null) child.kill();
  if (provider) await new Promise(resolve => provider.close(resolve));
  await delay(500); rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}
