import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { basename, dirname, join, resolve } from 'node:path';
import { cpus, tmpdir, totalmem } from 'node:os';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import { createPage, evaluate, launchIsolatedBrowser, type IsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { concurrentUiResult, parseConcurrentOptions } from './benchmark-concurrent-support.js';
import { parseConcurrentOllama, requestLocalOllama, summarizeOllama, verifyLocalOllama } from './benchmark-concurrent-ollama.js';
import { monitorNvidia } from './nvidia-telemetry.js';

const parsed = parseConcurrentOllama(process.argv.slice(2));
const options = parseConcurrentOptions(parsed.args);
const executable = discoverBrowserExecutable();
if (!executable || !existsSync(resolve('dist/main.js')) || !existsSync(resolve('dist/workspace-validation.js')) ||
    !existsSync(resolve('web/dist/index.html'))) throw new Error('CONCURRENT_BENCHMARK_BUILD_OR_BROWSER_REQUIRED');
const addon = loadNativeWorkspaceAddon();
if (!addon) throw new Error('CONCURRENT_BENCHMARK_NATIVE_WORKSPACE_REQUIRED');
const directory = mkdtempSync(join(tmpdir(), 'echa-concurrent-benchmark-'));
const token = randomBytes(32).toString('hex');
let server: ChildProcess | undefined, browser: IsolatedBrowser | undefined, voice: Worker | undefined;
let capability: ReturnType<typeof addon.openWorkspaceRoot> | undefined;
const eventLoop = monitorEventLoopDelay({ resolution: 10 });
const runDeadline = performance.now() + (parsed.ollama ? 300_000 : 120_000);
const inferenceStop = new AbortController();
let gpu: ReturnType<typeof monitorNvidia> | undefined;
let inference: Promise<void> | undefined;
let sampling: NodeJS.Timeout | undefined;
let stop = false, engineering: Promise<void> | undefined;
let voiceDone: Promise<{ count: number; processingMs: number }> | undefined;
let failure: unknown;

async function port(): Promise<number> {
  const socket = createServer();
  await new Promise<void>((ok, fail) => { socket.once('error', fail); socket.listen(0, '127.0.0.1', ok); });
  const address = socket.address();
  if (!address || typeof address === 'string') throw new Error('CONCURRENT_BENCHMARK_PORT');
  await new Promise<void>((ok, fail) => socket.close(error => error ? fail(error) : ok()));
  return address.port;
}

try {
  const temp = join(directory, 'temp'), workspace = join(directory, 'workspace');
  mkdirSync(temp); mkdirSync(workspace);
  for (let i = 0; i < options.files; i++) {
    writeFileSync(join(workspace, `module${i}.ts`), `export interface Item${i} { value: number }\nexport const item${i}: Item${i} = { value: ${i} };\n`);
  }
  const identity = await captureWorkspaceDirectoryIdentity(workspace);
  if (!identity) throw new Error('CONCURRENT_BENCHMARK_WORKSPACE');
  capability = addon.openWorkspaceRoot(identity.path, identity.device, identity.inode);
  // The production compiler worker is loaded from the built distribution.
  const validation = await import(pathToFileURL(resolve('dist/workspace-validation.js')).href) as typeof import('../src/workspace-validation.js');
  const listen = await port(), origin = `http://127.0.0.1:${listen}`;
  server = spawn(process.execPath, [resolve('dist/main.js')], { windowsHide: true, stdio: 'ignore', env: {
    PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: temp, TMP: temp, TMPDIR: temp,
    ECHA_API_TOKEN: token, ECHA_PORT: String(listen), ECHA_DB_PATH: join(directory, 'fixture.sqlite'), ECHA_WORKSPACE_ROOT: workspace
  } });
  let spawnError = false; server.once('error', () => { spawnError = true; });
  const startupDeadline = performance.now() + 60_000;
  for (;;) {
    if (spawnError || server.exitCode !== null || performance.now() > startupDeadline) throw new Error('CONCURRENT_BENCHMARK_SERVER');
    try { if ((await fetch(`${origin}/health`, { signal: AbortSignal.timeout(500) })).ok) break; } catch { /* wait */ }
    await delay(50);
  }
  browser = await launchIsolatedBrowser(executable);
  const { client } = browser;
  const page = await createPage(client, origin), session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function waitFor(expression: string) {
    const deadline = Math.min(runDeadline, performance.now() + 20_000);
    while (performance.now() < deadline) { if (await read<boolean>(expression)) return; await delay(20); }
    throw new Error('CONCURRENT_BENCHMARK_RENDER_TIMEOUT');
  }
  await waitFor(`Boolean(document.querySelector('#api-token'))`);
  await read(`document.querySelector('#api-token')?.focus()`);
  await client.send('Input.insertText', { text: token }, session);
  await read(`document.querySelector('#api-token')?.form.requestSubmit()`);
  await waitFor(`Boolean(document.querySelector('#workspace-home'))`);
  async function navigate(name: 'home' | 'activity') {
    const selector = `#workspace-${name}`;
    const point = await read<{ x: number; y: number } | null>(`(() => { const e = document.querySelector(${JSON.stringify(selector)});
      if (!e || e.disabled) return null; const r = e.getBoundingClientRect(); return r.width && r.height ? { x: r.x + r.width/2, y: r.y + r.height/2 } : null; })()`);
    if (!point) throw new Error('CONCURRENT_BENCHMARK_CONTROL');
    const start = performance.now();
    await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 }, session);
    await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 }, session);
    await waitFor(`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-current') === 'page'`);
    await read(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
    return performance.now() - start;
  }
  async function measure() {
    const samples: number[] = [];
    for (let i = 0; i < options.warmup + options.iterations; i++) {
      const elapsed = await navigate(i % 2 ? 'home' : 'activity');
      if (i >= options.warmup) samples.push(elapsed);
    }
    return samples;
  }
  const baseline = await measure();
  await navigate('home');
  let validations = 0, validationMs = 0, peakRssBytes = process.memoryUsage().rss;
  eventLoop.enable();
  sampling = setInterval(() => { peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss); }, 50);
  voice = new Worker(new URL('./benchmark-concurrent-voice.ts', import.meta.url));
  let voiceStarted!: () => void, voiceStartFailed!: (error: Error) => void;
  const started = new Promise<void>((ok, fail) => { voiceStarted = ok; voiceStartFailed = fail; });
  voiceDone = new Promise((ok, fail) => {
    voice!.on('message', (message: { kind: string; count: number; processingMs: number }) => {
      if (message.kind === 'started') voiceStarted();
      if (message.kind === 'done') ok(message);
    });
    voice!.once('error', error => { voiceStartFailed(error); fail(error); });
    voice!.once('exit', code => { if (code !== 0 || !stop) { const error = new Error('VOICE_BENCHMARK_WORKER_FAILED'); voiceStartFailed(error); fail(error); } });
  });
  // Attach a handler immediately so worker failures cannot become unhandled rejections.
  void voiceDone.catch(() => {});
  await started;
  let firstValidation!: () => void, firstFailed!: (error: unknown) => void;
  const ready = new Promise<void>((ok, fail) => { firstValidation = ok; firstFailed = fail; });
  engineering = (async () => {
    try {
      while (!stop) {
        if (performance.now() >= runDeadline) throw new Error('CONCURRENT_BENCHMARK_TIMEOUT');
        const result = await validation.validateWorkspaceSources(identity, capability!, addon, AbortSignal.timeout(30_000), true);
        if (!result.build?.success || result.filesChecked !== options.files || result.truncated) throw new Error('CONCURRENT_BENCHMARK_VALIDATION');
        validations++; validationMs += result.durationMs;
        if (validations === 1) firstValidation();
      }
    } catch (error) { firstFailed(error); throw error; }
  })();
  void engineering.catch(() => {});
  await ready;
  let inferenceReport: { model: string; digest: string; metrics: ReturnType<typeof summarizeOllama>; overlappingRequests: number;
    cancellation: { firstMs: number; cleanupMs: number }; nvidia: Awaited<ReturnType<ReturnType<typeof monitorNvidia>['stop']>> } | undefined;
  if (parsed.ollama) {
    const config = parsed.ollama, digest = await verifyLocalOllama(config);
    gpu = monitorNvidia();
    // The cancelled request is separate from the completed latency samples.
    const cancellation = await requestLocalOllama(config, inferenceStop.signal, undefined, true);
    if (cancellation.cancellationMs === undefined) throw new Error('CONCURRENT_OLLAMA_CANCELLATION');
    const samples: Array<{ firstMs: number; totalMs: number }> = [];
    let measuring = false, finishedMeasuring = false, overlappingRequests = 0;
    let firstReady!: () => void, firstFailed!: (error: unknown) => void;
    const first = new Promise<void>((ok, fail) => { firstReady = ok; firstFailed = fail; });
    inference = (async () => {
      try {
        while (!inferenceStop.signal.aborted && !finishedMeasuring && samples.length < 100) {
          if (performance.now() >= runDeadline) throw new Error('CONCURRENT_OLLAMA_TIMEOUT');
          const overlaps = measuring;
          const sample = await requestLocalOllama(config, inferenceStop.signal);
          if (overlaps || measuring) overlappingRequests++;
          samples.push(sample); if (samples.length === 1) firstReady();
        }
        if (!finishedMeasuring && !inferenceStop.signal.aborted) throw new Error('CONCURRENT_OLLAMA_REQUEST_LIMIT');
      } catch (error) {
        if (!inferenceStop.signal.aborted) { firstFailed(error); throw error; }
      }
    })();
    void inference.catch(() => {});
    await first;
    measuring = true;
    const loaded = await measure();
    measuring = false;
    finishedMeasuring = true; await inference;
    if (!overlappingRequests) throw new Error('CONCURRENT_OLLAMA_NO_OVERLAP');
    if (await verifyLocalOllama(config) !== digest) throw new Error('CONCURRENT_OLLAMA_MODEL_CHANGED');
    inferenceReport = { model: config.model, digest, metrics: summarizeOllama(samples), overlappingRequests,
      cancellation: { firstMs: Math.round(cancellation.firstMs), cleanupMs: Math.round(cancellation.cancellationMs * 1000) / 1000 },
      nvidia: await gpu.stop() }; gpu = undefined;
    await finish(loaded, inferenceReport);
  } else await finish(await measure());

  async function finish(loaded: number[], live?: typeof inferenceReport) {
  stop = true; voice!.postMessage('stop');
  const [voiceStats] = await Promise.all([voiceDone, engineering]);
  clearInterval(sampling); sampling = undefined; eventLoop.disable();
  const result = concurrentUiResult(baseline, loaded, options);
  process.stdout.write(JSON.stringify({ schemaVersion: 1, benchmark: 'concurrent-local-v1', generatedAt: new Date().toISOString(), workload: options,
    environment: { platform: process.platform, arch: process.arch, node: process.version, browser: browser!.browserProduct,
      browserVersion: browser!.browserVersion, cpu: cpus()[0]?.model, logicalCpus: cpus().length, totalMemoryBytes: totalmem() },
    ...result, ...(live ? { liveOllama: live } : {}), engineering: { validations, totalProcessingMs: validationMs }, voice: { pcmPasses: voiceStats!.count, totalProcessingMs: Math.round(voiceStats!.processingMs) },
    resources: { peakRunnerRssBytes: peakRssBytes, runnerEventLoopP95Ms: Math.round(eventLoop.percentile(95) / 1_000_000 * 1000) / 1000 },
    limitations: ['Production browser UI and local TypeScript build run concurrently with production PCM resampling and voice activity detection on synthetic audio.',
      live ? 'Live local Ollama inference is measured. NVIDIA samples are device-wide and may include other applications. Cancellation measures client cleanup only.' : 'No LLM inference or GPU utilization is measured in the default workload.',
      'No microphone or STT/TTS model is measured. RSS and event-loop metrics cover the runner and its workers only. Sustained thermal behavior is not established.',
      'UI latency includes CDP round trips and two animation frames. The budget is configurable and does not certify target hardware.'] }, null, 2) + '\n');
  if (!result.passed) process.exitCode = 1;
  }
} catch (error) { failure = error; }
finally {
  stop = true;
  inferenceStop.abort();
  if (inference) try { await inference; } catch (error) { failure ??= error; }
  if (gpu) try { await gpu.stop(); } catch (error) { failure ??= error; }
  if (sampling) clearInterval(sampling);
  eventLoop.disable();
  if (voice) { try { voice.postMessage('stop'); await voice.terminate(); } catch (error) { failure ??= error; } }
  if (engineering) try { await engineering; } catch (error) { failure ??= error; }
  try { capability?.close?.(); } catch (error) { failure ??= error; }
  try { await browser?.close(); } catch (error) { failure ??= error; }
  if (server && server.exitCode === null && server.signalCode === null) {
    const child = server;
    try { await new Promise<void>((ok, fail) => {
      const kill = setTimeout(() => child.kill('SIGKILL'), 3000);
      const deadline = setTimeout(() => fail(new Error('CONCURRENT_BENCHMARK_SERVER_STOP')), 8000);
      child.once('exit', () => { clearTimeout(kill); clearTimeout(deadline); ok(); }); child.kill();
    }); } catch (error) { failure ??= error; }
  }
  if (dirname(resolve(directory)) !== resolve(tmpdir()) || !/^echa-concurrent-benchmark-[A-Za-z0-9]+$/u.test(basename(directory))) {
    failure ??= new Error('CONCURRENT_BENCHMARK_TEMP_SCOPE');
  } else try { rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (error) { failure ??= error; }
}
if (failure) {
  // Provider errors and response bodies must never be printed by the CLI.
  process.stderr.write('CONCURRENT_BENCHMARK_FAILED\n');
  process.exitCode = 1;
}
