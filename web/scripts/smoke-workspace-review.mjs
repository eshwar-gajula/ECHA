import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Store } from '../../dist/storage.js';
import { captureWorkspaceDirectoryIdentity } from '../../dist/workspace-boundary.js';
import { terminateWindowsProfileProcesses } from '../../dist/cdp.js';
import { cleanupSmokeBrowser } from './smoke-browser-cleanup.mjs';

if (process.platform !== 'win32') throw new Error('This smoke requires Windows native workspace support.');
const root = resolve(import.meta.dirname, '../..');
const temp = mkdtempSync(join(tmpdir(), 'echa-review-smoke-'));
const workspace = join(temp, 'workspaces'), profile = join(temp, 'browser-profile');
mkdirSync(workspace); mkdirSync(profile);
const token = randomBytes(32).toString('hex');
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
const children = [];
let browser, executable, socket;
const digest = text => createHash('sha256').update(text).digest('hex');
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
  const dbPath = join(temp, 'echa.db');
  const store = new Store(dbPath);
  let project, tasks;
  try {
    project = store.createProject('Claim review smoke'); tasks = [];
    for (const [name, source] of [['Review indicator', 'export function show(node: HTMLElement, value: string) { node.innerHTML = value; }\n'],
      ['High indicator', 'export function run(value: string) { return eval(value); }\n']]) {
      const dir = join(workspace, name); mkdirSync(dir); writeFileSync(join(dir, 'app.ts'), source);
      const identity = await captureWorkspaceDirectoryIdentity(dir); assert.ok(identity);
      const task = store.createTask(project.id, name); const running = store.transitionTask(project.id, task.id, task.revision, 'running');
      store.setTaskWorkspaceIdentity(project.id, task.id, identity);
      store.setTaskWorkspaceCompletionEvidence(project.id, task.id, 'Fixture source inspected', [{ kind: 'workspace.readText', path: 'app.ts', sha256: digest(source) }]);
      store.transitionTask(project.id, task.id, running.revision, 'verifying'); tasks.push(task);
    }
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
  socket = await connect(page.webSocketDebuggerUrl);
  await socket.send('Runtime.enable');
  const evaluate = async expression => { const result = await socket.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error('Page evaluation failed'); return result.result.value; };
  const select = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = async selector => { await wait(() => evaluate(`Boolean(${select(selector)})`), selector); await evaluate(`${select(selector)}.click()`); };
  const fill = async (selector, value) => { await wait(() => evaluate(`Boolean(${select(selector)})`), selector);
    await evaluate(`(() => { const el = ${select(selector)}; const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); })()`); };
  await fill('#api-token', token); await click('.unlock-card .primary-button');
  await click('#workspace-tasks');
  await wait(() => evaluate(`Boolean(document.querySelector('[data-task-id="${tasks[0].id}"]'))`), 'fixture task');
  await click(`[data-task-id="${tasks[0].id}"]`);
  await fill('#task-verification', 'Reviewed the template and confirmed its input is trusted.');
  const button = label => `Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
  const clickButton = async label => { await wait(() => evaluate(`Boolean((${button(label)}) && !(${button(label)}).disabled)`), label); await evaluate(`(${button(label)}).click()`); };
  assert.equal(await evaluate(`Boolean((${button('Submit verification')})?.disabled)`), true);
  await clickButton('Review saved sources');
  await wait(() => evaluate(`document.querySelector('[aria-label="Source review findings"]')?.textContent.includes('unsafe html')`), 'review finding');
  assert.equal(await evaluate(`Boolean((${button('Submit verification')})?.disabled)`), true);
  await fill('[aria-label="Source review findings"] textarea', 'The template is reviewed and its content is trusted.');
  await clickButton('Submit verification');
  const taskUrl = id => `${origin}/v1/projects/${project.id}/tasks/${id}`;
  await wait(async () => (await (await fetch(taskUrl(tasks[0].id), { headers })).json()).state === 'completed', 'reviewed task completion');
  await click(`[data-task-id="${tasks[1].id}"]`);
  await fill('#task-verification', 'Inspect the high severity finding before completion.');
  await clickButton('Review saved sources');
  await wait(() => evaluate(`document.querySelector('[aria-label="Source review findings"]')?.textContent.includes('dynamic code')`), 'high severity finding');
  assert.equal(await evaluate(`Boolean((${button('Submit verification')})?.disabled)`), true);
  assert.equal((await (await fetch(taskUrl(tasks[1].id), { headers })).json()).state, 'verifying');
  console.log('Production claim-only review CDP passed: scoped real source review, required rationale, successful acknowledgment, and high-severity block. Seeded task claims; no inference.');
} finally {
  socket?.close();
  if (browser && executable) await cleanupSmokeBrowser({ child: browser, profile, executable, terminateProfile: terminateWindowsProfileProcesses });
  for (const child of children) if (child !== browser && child.exitCode === null) child.kill();
  await delay(500);
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}
