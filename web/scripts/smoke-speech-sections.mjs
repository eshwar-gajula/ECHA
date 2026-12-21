import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Store } from '../../dist/storage.js';
import { terminateWindowsProfileProcesses } from '../../dist/cdp.js';
import { cleanupSmokeBrowser } from './smoke-browser-cleanup.mjs';

if (process.platform !== 'win32') throw new Error('This smoke requires Windows native workspace support.');
const root = resolve(import.meta.dirname, '../..');
const temp = mkdtempSync(join(tmpdir(), 'echa-speech-sections-smoke-'));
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
try {
  const dbPath = join(temp, 'echa.db'), store = new Store(dbPath);
  try {
    const project = store.createProject('Speech sections fixture');
    const conversation = store.createConversation(project.id, 'Speech sections conversation');
    const paragraph = ('A long example sentence for local speech selection. '.repeat(8)).slice(0, 357) + '.';
    store.addMessage(project.id, conversation.id, 'assistant', Array(45).fill(paragraph).join('\n\n') + '\n\nFinal section for local speech.');
  } finally { store.close(); }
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
  await wait(() => evaluate(`Boolean(Array.from(document.querySelectorAll('.conversation-item')).find(el => el.textContent.includes('Speech sections conversation')))`), 'fixture conversation');
  await evaluate(`Array.from(document.querySelectorAll('.conversation-item')).find(el => el.textContent.includes('Speech sections conversation'))?.click()`);
  await wait(() => evaluate(`Boolean(${select('.local-speech-section-jump input')})`), 'long answer section jump', 60_000);
  await socket.send('Page.bringToFront'); await socket.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const selector = '.local-speech-section-jump input';
  const last = await evaluate(`Number(${select(selector)}.max)`);
  assert.ok(last > 40);
  await evaluate(`(() => { const el = ${select(selector)}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(String(last))}); el.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await click('.local-speech-section-jump button');
  await wait(() => evaluate(`${select(selector)}.value === ${JSON.stringify(String(last))} && document.querySelector('.local-speech-section')?.textContent.includes('Section ' + ${last} + ' of')`), 'last section selected', 5000).catch(async error => {
    throw new Error(`${error.message}; ${await evaluate(`JSON.stringify({input:${select(selector)}?.value, section:${select('.local-speech-section')}?.textContent})`)}`);
  });
  assert.equal(await evaluate(`Boolean(${select('.local-speech-player audio')})`), false, 'Selection does not start playback or synthesis');
  await click('button[data-local-speech-output]');
  await wait(() => evaluate(`Boolean(${select('.local-speech-player audio')})`), 'real local Kokoro section synthesis', 240_000).catch(async error => {
    throw new Error(`${error.message}; ${await evaluate(`document.querySelector('.local-speech-output')?.textContent`)}`);
  });
  assert.equal(await evaluate(`${select('.local-speech-player audio')}.paused && !${select('.local-speech-player audio')}.autoplay`), true);
  await evaluate(`Array.from(document.querySelectorAll('.local-speech-section-navigation button')).find(el => el.textContent.includes('Previous section'))?.click()`);
  await wait(() => evaluate(`!${select('.local-speech-player audio')} && ${select(selector)}.value === ${JSON.stringify(String(last - 1))}`), 'section change discards previous audio');
  console.log('Production speech sections CDP passed: long answer selection, real local Kokoro synthesis of final section, no autoplay, and discard on section change.');
} finally {
  socket?.close();
  if (browser && executable) await cleanupSmokeBrowser({ child: browser, profile, executable, terminateProfile: terminateWindowsProfileProcesses });
  for (const child of children) if (child !== browser && child.exitCode === null) {
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill(); await Promise.race([exited, delay(5000)]);
  }
  for (let attempt = 0; ; attempt++) {
    try { rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); break; }
    catch (error) { if (attempt >= 5 || error?.code !== 'EPERM') throw error; await delay(1000); }
  }
}
