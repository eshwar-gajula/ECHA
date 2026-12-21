import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, openSync, closeSync, fstatSync, readSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { cpus, tmpdir, totalmem } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { createPage, evaluate, launchIsolatedBrowser, type IsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { Store } from '../src/storage.js';
import { compareUiBenchmark, evaluateUiBudgets, evaluateUiRegression, parseUiBenchmarkOptions } from './benchmark-ui-support.js';

const options = parseUiBenchmarkOptions(process.argv.slice(2));
const executable = discoverBrowserExecutable();
if (!executable || !existsSync(resolve('dist/main.js')) || !existsSync(resolve('web/dist/index.html'))) throw new Error('UI_BENCHMARK_BUILD_OR_BROWSER_REQUIRED');
const directory = mkdtempSync(join(tmpdir(), 'echa-ui-benchmark-'));
const childTemp = join(directory, 'temp'); mkdirSync(childTemp);
const token = randomBytes(32).toString('hex');
let server: ChildProcess | undefined, browser: IsolatedBrowser | undefined;

async function availablePort(): Promise<number> {
  const socket = createServer();
  await new Promise<void>((resolve, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', resolve); });
  const address = socket.address();
  if (!address || typeof address === 'string') throw new Error('UI_BENCHMARK_PORT_UNAVAILABLE');
  await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  return address.port;
}

try {
  const database = join(directory, 'fixture.sqlite');
  let projectId: string, conversationId: string, otherConversationId: string;
  const store = new Store(database);
  try {
    const project = store.createProject('UI benchmark');
    projectId = project.id;
    const conversation = store.createConversation(project.id, 'Synthetic long session');
    conversationId = conversation.id;
    for (let i = 0; i < 1000; i++) store.addMessage(project.id, conversation.id, i % 2 ? 'assistant' : 'user', `Synthetic message ${i}`);
    otherConversationId = store.createConversation(project.id, 'Synthetic comparison session').id;
  } finally { store.close(); }
  const port = await availablePort(), origin = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [resolve('dist/main.js')], { windowsHide: true, stdio: 'ignore', env: {
    PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: childTemp, TMP: childTemp, TMPDIR: childTemp,
    ECHA_API_TOKEN: token, ECHA_PORT: String(port), ECHA_DB_PATH: database, ECHA_WORKSPACE_ROOT: directory
  } });
  let spawnFailed = false;
  server.once('error', () => { spawnFailed = true; });
  const deadline = performance.now() + 60_000;
  for (;;) {
    if (spawnFailed || server.exitCode !== null || performance.now() > deadline) throw new Error('UI_BENCHMARK_SERVER_FAILED');
    try { if ((await fetch(`${origin}/health`, { signal: AbortSignal.timeout(500) })).ok) break; } catch { /* wait for startup */ }
    await delay(50);
  }
  // Browser profiles are created under the current process's OS temporary root.
  browser = await launchIsolatedBrowser(executable);
  const { client } = browser;
  const navStart = performance.now();
  const page = await createPage(client, origin);
  const session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  await evaluate(client, session, `document.querySelector('#api-token')?.focus()`);
  await client.send('Input.insertText', { text: token }, session);
  await evaluate(client, session, `document.querySelector('#api-token')?.form.requestSubmit()`);
  async function waitFor(expression: string): Promise<void> {
    const end = performance.now() + 20_000;
    while (performance.now() < end) {
      if (await evaluate<boolean>(client, session, expression)) return;
      await delay(25);
    }
    throw new Error('UI_BENCHMARK_RENDER_TIMEOUT');
  }
  await waitFor(`Boolean(document.querySelector('#workspace-home'))`);
  const navigationMs = Math.round((performance.now() - navStart) * 100) / 100;
  const samples: Record<string, number[]> = { home: [], activity: [], projects: [], tasks: [], 'conversation.open': [], 'conversation.scroll': [] };
  const twoFrames = () => evaluate(client, session, 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
  async function clickSelector(selector: string): Promise<void> {
    const point = await evaluate<{ x: number; y: number } | null>(client, session, `(() => {
      const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) return null;
      el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect();
      return r.width && r.height ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
    })()`);
    if (!point) throw new Error('UI_BENCHMARK_CONTROL_UNAVAILABLE');
    await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 }, session);
    await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 }, session);
  }
  async function activateConversation(selector: string): Promise<void> {
    const focused = await evaluate<boolean>(client, session, `(() => { const el = document.querySelector(${JSON.stringify(selector)});
      if (!el || el.disabled) return false; el.focus(); return document.activeElement === el; })()`);
    if (!focused) throw new Error('UI_BENCHMARK_CONTROL_UNAVAILABLE');
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, session);
    await client.send('Input.dispatchKeyEvent', { type: 'char', text: '\r', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, session);
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, session);
  }
  async function clickAndMeasure(name: string): Promise<number> {
    const selector = `#workspace-${name}`;
    const point = await evaluate<{ x: number; y: number }>(client, session, `(() => {
      const element = document.querySelector(${JSON.stringify(selector)}); if (!element || element.disabled) return null;
      const rect = element.getBoundingClientRect(); return rect.width && rect.height ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } : null;
    })()`);
    if (!point) throw new Error('UI_BENCHMARK_CONTROL_UNAVAILABLE');
    const start = performance.now();
    await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 }, session);
    await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 }, session);
    await waitFor(`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-current') === 'page'`);
    await twoFrames();
    return performance.now() - start;
  }
  for (let i = 0; i < options.warmup + options.iterations; i++) {
    // Home between screens ensures every measured action changes the view.
    for (const name of ['activity', 'home', 'projects', 'home', 'tasks', 'home']) {
      const elapsed = await clickAndMeasure(name);
      if (i >= options.warmup && (name !== 'home' || samples.home!.length < i - options.warmup + 1)) samples[name]!.push(elapsed);
    }
  }
  await clickSelector('#workspace-chat');
  const conversationSelector = `.conversation-item[data-conversation-id="${conversationId}"]`;
  const otherSelector = `.conversation-item[data-conversation-id="${otherConversationId}"]`;
  await waitFor(`Boolean(document.querySelector(${JSON.stringify(conversationSelector)}))`);
  const fixtureResponse = await fetch(`${origin}/v1/projects/${projectId}/conversations/${conversationId}/messages?limit=50`, { headers: { authorization: `Bearer ${token}` } });
  if (!fixtureResponse.ok || ((await fixtureResponse.json()) as { messages: unknown[] }).messages.length !== 50) throw new Error('UI_BENCHMARK_FIXTURE_INVALID');
  for (let i = 0; i < options.warmup + options.iterations; i++) {
    await activateConversation(otherSelector);
    await waitFor(`document.querySelector(${JSON.stringify(otherSelector)})?.classList.contains('selected') && !document.querySelector('.virtual-conversation-list [role=listitem]')`);
    const start = performance.now();
    await activateConversation(conversationSelector);
    await waitFor(`document.querySelector(${JSON.stringify(conversationSelector)})?.classList.contains('selected') && document.querySelector('.virtual-conversation-list [role=listitem]')?.getAttribute('aria-setsize') === '50'`);
    await twoFrames();
    if (i >= options.warmup) samples['conversation.open']!.push(performance.now() - start);
  }
  // Load all pages through the actual UI before measuring virtualized scrolling.
  for (let pageIndex = 0; pageIndex < 20; pageIndex++) {
    const state = await evaluate<{ count: number; older: boolean }>(client, session, `({
      count: Number(document.querySelector('.virtual-conversation-list [role=listitem]')?.getAttribute('aria-setsize') ?? 0),
      older: Boolean(document.querySelector('[data-history-older]')) })`);
    if (!state.older) { if (state.count !== 1000) throw new Error('UI_BENCHMARK_HISTORY_INCOMPLETE'); break; }
    await clickSelector('[data-history-older]');
    await waitFor(`Number(document.querySelector('.virtual-conversation-list [role=listitem]')?.getAttribute('aria-setsize') ?? 0) > ${state.count}`);
    if (pageIndex === 19) throw new Error('UI_BENCHMARK_HISTORY_INCOMPLETE');
  }
  const viewport = await evaluate<{ x: number; y: number } | null>(client, session, `(() => { const el = document.querySelector('.messages');
    if (!el || el.scrollHeight <= el.clientHeight) return null; el.scrollTop = (el.scrollHeight - el.clientHeight) / 2;
    const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  if (!viewport) throw new Error('UI_BENCHMARK_SCROLL_UNAVAILABLE');
  await twoFrames();
  for (let i = 0; i < options.warmup + options.iterations; i++) {
    const before = await evaluate<number>(client, session, `document.querySelector('.messages').scrollTop`);
    const start = performance.now();
    await client.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...viewport, deltaX: 0, deltaY: i % 2 ? -480 : 480 }, session);
    await waitFor(`Math.abs(document.querySelector('.messages').scrollTop - ${before}) > 20`);
    await twoFrames();
    if (i >= options.warmup) samples['conversation.scroll']!.push(performance.now() - start);
  }
  const result = evaluateUiBudgets(navigationMs, samples, options);
  const environment = { platform: process.platform, arch: process.arch, node: process.version, browser: browser.browserProduct,
    browserVersion: browser.browserVersion, cpu: cpus()[0]?.model ?? 'unknown', totalMemoryBytes: totalmem() };
  let comparison: ReturnType<typeof compareUiBenchmark> | undefined;
  let regression: ReturnType<typeof evaluateUiRegression> | undefined;
  if (options.baseline) {
    const file = openSync(options.baseline, 'r');
    try {
      const info = fstatSync(file);
      if (!info.isFile() || info.size > 1024 * 1024) throw new Error('INCOMPATIBLE_UI_BENCHMARK_BASELINE');
      const buffer = Buffer.alloc(1024 * 1024 + 1);
      let length = 0;
      while (length < buffer.length) {
        const count = readSync(file, buffer, length, buffer.length - length, null);
        if (!count) break;
        length += count;
      }
      if (length > 1024 * 1024) throw new Error('INCOMPATIBLE_UI_BENCHMARK_BASELINE');
      const baseline: unknown = JSON.parse(buffer.subarray(0, length).toString('utf8'));
      comparison = compareUiBenchmark(baseline, options, environment, navigationMs, result.metrics);
      if (options.maxRegressionPercent !== undefined) {
        regression = evaluateUiRegression(baseline, navigationMs, result.metrics, options.maxRegressionPercent, options.regressionFloorMs ?? 10);
      }
    } finally { closeSync(file); }
  }
  const { baseline: _baseline, maxRegressionPercent: _percent, regressionFloorMs: _floor, ...workload } = options;
  process.stdout.write(JSON.stringify({ schemaVersion: 1, generatedAt: new Date().toISOString(), workload: { ...workload, messages: 1000 },
    environment, ...result, passed: result.passed && (regression?.passed ?? true),
    ...(comparison ? { comparison } : {}), ...(regression ? { regression } : {}),
    notes: ['Isolated production UI, fresh browser profile, synthetic database, 1280x900 viewport.',
      'Navigation includes page creation, login and initial Home render. Workspace interactions use CDP mouse input and two animation frames.',
      'Conversation opening uses keyboard activation of the focused conversation control.',
      'Conversation opening loads the latest page of a 1,000-message session. Scroll uses real wheel input after loading all 1,000 messages through the UI.',
      'Timings include CDP round trips and render polling. Headless measurements do not establish screen-reader or physical-device performance.'] }, null, 2) + '\n');
  if (!result.passed || regression?.passed === false) process.exitCode = 1;
} finally {
  try { await browser?.close(); }
  finally {
    if (server && server.exitCode === null && server.signalCode === null) {
      const child = server;
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => { child.kill('SIGKILL'); }, 3000);
        const deadline = setTimeout(() => reject(new Error('UI_BENCHMARK_SERVER_STOP_FAILED')), 8000);
        child.once('exit', () => { clearTimeout(timeout); clearTimeout(deadline); resolve(); });
        child.kill();
      });
    }
    if (dirname(resolve(directory)) !== resolve(tmpdir()) || !/^echa-ui-benchmark-[A-Za-z0-9]+$/u.test(basename(directory))) throw new Error('UI_BENCHMARK_TEMP_SCOPE_INVALID');
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
