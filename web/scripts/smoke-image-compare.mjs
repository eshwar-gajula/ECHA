import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { Store } from '../../dist/storage.js';
import { terminateWindowsProfileProcesses } from '../../dist/cdp.js';
import { cleanupSmokeBrowser } from './smoke-browser-cleanup.mjs';

if (process.platform !== 'win32') throw new Error('This smoke requires Windows native workspace support.');
const root = resolve(import.meta.dirname, '../..');
const temp = mkdtempSync(join(tmpdir(), 'echa-image-compare-smoke-'));
const workspace = join(temp, 'workspaces'), profile = join(temp, 'browser-profile');
mkdirSync(workspace); mkdirSync(profile);
const token = randomBytes(32).toString('hex');
const children = [];
let browser, executable, socket;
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
function fixture(name, changed = false, width = 4) {
  const canvas = createCanvas(width, 2), ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, width, 2);
  if (changed) { ctx.fillStyle = '#f00'; ctx.fillRect(0, 0, 1, 1); }
  const path = join(temp, name); writeFileSync(path, canvas.toBuffer('image/png')); return path;
}
try {
  const dbPath = join(temp, 'echa.db'), store = new Store(dbPath);
  try { store.createProject('Image comparison fixture'); } finally { store.close(); }
  const first = fixture('first.png'), second = fixture('second.png', true), replacement = fixture('replacement.png'), mismatch = fixture('mismatch.png', false, 5);
  const apiPort = await port(), cdpPort = await port(), origin = `http://127.0.0.1:${apiPort}`;
  start(process.execPath, ['dist/main.js'], { ECHA_API_TOKEN: token, ECHA_DB_PATH: dbPath, ECHA_PORT: String(apiPort),
    ECHA_WORKSPACE_ROOT: workspace, ECHA_OLLAMA_URL: 'http://127.0.0.1:1/v1', TEMP: temp, TMP: temp });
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
  await click('.unlock-card .primary-button'); await click('#workspace-artifacts');
  const summary = `Array.from(document.querySelectorAll('details summary')).find(el => el.textContent.trim() === 'Local image tools')`;
  await wait(() => evaluate(`Boolean(${summary})`), 'local image tools'); await evaluate(`(${summary}).click()`);
  const panel = '[aria-labelledby="local-image-compare-title"]', input = `${panel} input[type=file]`;
  await wait(() => evaluate(`document.querySelectorAll(${JSON.stringify(input)}).length === 2`), 'comparison inputs');
  await evaluate(`(() => { const original = window.fetch; window.__comparisonRequests = 0; window.fetch = function(...args) {
    if (String(args[0]).includes('/images/compare')) window.__comparisonRequests++; return original.apply(this, args); }; })()`);
  async function setFile(index, path) {
    const { root: doc } = await socket.send('DOM.getDocument');
    const nodes = (await socket.send('DOM.querySelectorAll', { nodeId: doc.nodeId, selector: input })).nodeIds;
    assert.equal(nodes.length, 2);
    await socket.send('DOM.setFileInputFiles', { nodeId: nodes[index], files: [path] });
  }
  const preview = n => `${panel} img[alt="Selected image ${n} preview"]`;
  const consentExpr = `Array.from(document.querySelectorAll(${JSON.stringify(`${panel} input[type=checkbox]`)}))[1]`;
  const compare = `Array.from(document.querySelectorAll(${JSON.stringify(`${panel} button`)})).find(el => el.textContent.trim() === 'Compare images')`;
  await setFile(0, first); await setFile(1, second);
  await wait(() => evaluate(`Boolean(${select(preview(1))}?.naturalWidth && ${select(preview(2))}?.naturalWidth)`), 'decoded previews');
  assert.equal(await evaluate(`(${compare}).disabled`), true);
  assert.equal(await evaluate('window.__comparisonRequests'), 0);
  const oldUrl = await evaluate(`${select(preview(2))}.src`);
  await evaluate(`(${consentExpr}).click()`);
  await wait(() => evaluate(`!(${compare}).disabled`), 'consent enables comparison');
  await setFile(1, replacement);
  await wait(() => evaluate(`Boolean(${select(preview(2))}?.naturalWidth && ${select(preview(2))}.src !== ${JSON.stringify(oldUrl)} && (${compare}).disabled && !(${consentExpr}).checked)`), 'replacement resets consent');
  assert.equal(await evaluate(`fetch(${JSON.stringify(oldUrl)}).then(() => false, () => true)`), true, 'replaced preview URL is revoked');
  assert.equal(await evaluate('window.__comparisonRequests'), 0);
  await evaluate(`(${consentExpr}).click()`); await wait(() => evaluate(`!(${compare}).disabled`), 'renewed consent');
  await evaluate(`(${compare}).click()`);
  await wait(() => evaluate(`Boolean(${select(`${panel} .local-image-comparison-result`)})`), 'real comparison result');
  assert.equal(await evaluate('window.__comparisonRequests'), 1);
  assert.equal(await evaluate(`${select(`${panel} .local-image-comparison-result`)}.textContent.includes('0 changed')`), true);
  await setFile(1, mismatch); await wait(() => evaluate(`Boolean(${select(preview(2))}?.naturalWidth === 5)`), 'mismatched preview');
  await evaluate(`(${consentExpr}).click()`); await wait(() => evaluate(`!(${compare}).disabled`), 'mismatch consent'); await evaluate(`(${compare}).click()`);
  await wait(() => evaluate(`Boolean(${select(`${panel} [role=alert]`)}?.textContent.includes('same dimensions'))`), 'dimension error');
  assert.equal(await evaluate('window.__comparisonRequests'), 2);
  const lastUrl = await evaluate(`${select(preview(2))}.src`);
  await evaluate(`window.dispatchEvent(new PageTransitionEvent('pagehide'))`);
  await wait(() => evaluate(`!${select(preview(1))} && !${select(preview(2))} && !(${consentExpr}).checked`), 'page-hide cleanup');
  assert.equal(await evaluate(`fetch(${JSON.stringify(lastUrl)}).then(() => false, () => true)`), true, 'hidden preview URL is revoked');
  console.log('Production image comparison CDP passed: decoded local previews, consent and replacement reset, real comparison, dimension error, page-hide cleanup. Isolated fixture; no external inference.');
} finally {
  socket?.close();
  if (browser && executable) await cleanupSmokeBrowser({ child: browser, profile, executable, terminateProfile: terminateWindowsProfileProcesses });
  for (const child of children) if (child !== browser && child.exitCode === null) child.kill();
  await delay(500); rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}
