import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Store } from '../../dist/storage.js';
import { terminateWindowsProfileProcesses } from '../../dist/cdp.js';
import { cleanupSmokeBrowser } from './smoke-browser-cleanup.mjs';

if (process.platform !== 'win32') throw new Error('This smoke requires Windows native workspace support.');
const root = resolve(import.meta.dirname, '../..');
const temp = mkdtempSync(join(tmpdir(), 'echa-audio-preview-smoke-'));
const workspace = join(temp, 'workspaces'), profile = join(temp, 'browser-profile');
mkdirSync(workspace); mkdirSync(profile);
const token = randomBytes(32).toString('hex'), children = [];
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
function wav(name, rate) {
  const frames = rate / 2, bytes = Buffer.alloc(44 + frames * 2);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(frames * 2, 40);
  const path = join(temp, name); writeFileSync(path, bytes); return path;
}
try {
  const dbPath = join(temp, 'echa.db'), store = new Store(dbPath);
  try { store.createProject('Audio preview fixture'); } finally { store.close(); }
  const first = wav('first.wav', 16_000), second = wav('second.wav', 24_000);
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
  await click('.unlock-card .primary-button');
  await wait(() => evaluate(`Boolean(${select('#workspace-chat')})`), 'conversation navigation');
  await evaluate(`${select('#workspace-chat')}.click()`);
  const summary = `Array.from(document.querySelectorAll('details summary')).find(el => el.textContent.trim() === 'Transcribe a local audio file')`;
  await wait(() => evaluate(`Boolean(${summary})`), 'audio import control'); await evaluate(`(${summary}).click()`);
  const panel = '.audio-transcription-import', input = `${panel} input[type=file]`, preview = `${panel} audio`, consent = `${panel} input[type=checkbox]`;
  const transcribe = `Array.from(document.querySelectorAll(${JSON.stringify(`${panel} button`)})).find(el => el.textContent.trim() === 'Transcribe locally')`;
  await wait(() => evaluate(`Boolean(${select(input)})`), 'audio input');
  await evaluate(`(() => { const original = window.fetch; window.__audioRequests = 0; window.fetch = function(...args) {
    if (String(args[0]).includes('speech')) window.__audioRequests++; return original.apply(this, args); }; })()`);
  async function setFile(path) {
    const { root: doc } = await socket.send('DOM.getDocument');
    const { nodeId } = await socket.send('DOM.querySelector', { nodeId: doc.nodeId, selector: input });
    await socket.send('DOM.setFileInputFiles', { nodeId, files: [path] });
  }
  await setFile(first);
  await wait(() => evaluate(`Boolean(${select(preview)} && ${select(preview)}.readyState >= 1)`), 'decoded WAV preview');
  const oldUrl = await evaluate(`${select(preview)}.src`);
  assert.equal(await evaluate(`(${transcribe}).disabled`), true);
  await evaluate(`${select(consent)}.click()`);
  await wait(() => evaluate(`!(${transcribe}).disabled`), 'consent enabled');
  await setFile(second);
  await wait(() => evaluate(`Boolean(${select(preview)} && ${select(preview)}.src !== ${JSON.stringify(oldUrl)} && ${select(preview)}.readyState >= 1 && !${select(consent)}.checked && (${transcribe}).disabled)`), 'replacement resets consent');
  assert.equal(await evaluate(`fetch(${JSON.stringify(oldUrl)}).then(() => false, () => true)`), true);
  assert.equal(await evaluate('window.__audioRequests'), 0, 'Preview must not load speech models');
  const lastUrl = await evaluate(`${select(preview)}.src`);
  await evaluate(`window.dispatchEvent(new PageTransitionEvent('pagehide'))`);
  await wait(() => evaluate(`!${select(preview)} && !${select(consent)}.checked && !${select(input)}.files.length`), 'page-hide cleanup');
  assert.equal(await evaluate(`fetch(${JSON.stringify(lastUrl)}).then(() => false, () => true)`), true);
  console.log('Production WAV preview CDP passed: decoded local playback controls, consent reset, URL revocation, no speech requests and page-hide cleanup. No physical audio or transcription tested.');
} finally {
  socket?.close();
  if (browser && executable) await cleanupSmokeBrowser({ child: browser, profile, executable, terminateProfile: terminateWindowsProfileProcesses });
  for (const child of children) if (child !== browser && child.exitCode === null) child.kill();
  await delay(500); rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}
