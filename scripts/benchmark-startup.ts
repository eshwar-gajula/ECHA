import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { arch, cpus, totalmem, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { Store } from '../src/storage.js';
import { compareStartupBenchmark, evaluateStartupBudgets, evaluateStartupRegression, parseStartupBenchmarkOptions } from './benchmark-startup-support.js';

const options = parseStartupBenchmarkOptions(process.argv.slice(2));
const entry = resolve('dist/main.js');
if (!existsSync(entry)) throw new Error('PRODUCTION_BUILD_REQUIRED');
const directory = mkdtempSync(join(tmpdir(), 'echa-startup-benchmark-'));
const childTemp = join(directory, 'temp');
mkdirSync(childTemp);
const samples: Record<string, number[]> = {
  'startup.freshDatabase': [], 'startup.existingDatabase': [], 'http.health': [], 'http.messages': [], 'http.events': []
};
const sessionCredential = (await import('node:crypto')).randomBytes(32).toString('hex');
let running: ChildProcess | undefined;

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('BENCHMARK_PORT_UNAVAILABLE');
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return address.port;
}

async function stop(): Promise<void> {
  const child = running; running = undefined;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); }, 3000);
    const deadline = setTimeout(() => reject(new Error('BENCHMARK_PROCESS_STOP_FAILED')), 8000);
    child.once('exit', () => { clearTimeout(timer); clearTimeout(deadline); resolve(); });
    child.once('error', () => { clearTimeout(timer); clearTimeout(deadline); reject(new Error('BENCHMARK_PROCESS_STOP_FAILED')); });
    child.kill();
  });
}

async function start(database: string): Promise<{ origin: string; elapsed: number }> {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  // Explicit environment avoids inheriting credentials, gateways, daemon settings or user configuration.
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '',
    TEMP: childTemp, TMP: childTemp, TMPDIR: childTemp, ECHA_API_TOKEN: sessionCredential, ECHA_PORT: String(port),
    ECHA_DB_PATH: database, ECHA_WORKSPACE_ROOT: directory };
  const begin = performance.now();
  const child = spawn(process.execPath, [entry], { env, stdio: 'ignore', windowsHide: true });
  running = child;
  let failed = false;
  child.once('error', () => { failed = true; });
  const deadline = begin + 60_000;
  while (performance.now() < deadline) {
    if (failed || child.exitCode !== null || child.signalCode !== null) throw new Error('BENCHMARK_START_FAILED');
    try {
      const response = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(500) });
      const body = await response.json() as { status?: string };
      if (response.ok && body.status === 'ok') return { origin, elapsed: performance.now() - begin };
    } catch { /* Wait for the isolated child to listen. */ }
    await delay(25);
  }
  throw new Error('BENCHMARK_START_TIMEOUT');
}

async function measure(origin: string, name: string, path: string): Promise<void> {
  for (let i = 0; i < options.warmup + options.requests; i++) {
    const begin = performance.now();
    const response = await fetch(origin + path, { headers: { authorization: `Bearer ${sessionCredential}` }, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error('BENCHMARK_RESPONSE_FAILED');
    await response.arrayBuffer();
    const elapsed = performance.now() - begin;
    if (i >= options.warmup) samples[name]!.push(elapsed);
  }
}

try {
  const database = join(directory, 'existing.sqlite');
  const store = new Store(database);
  let projectId: string, conversationId: string;
  try {
    const project = store.createProject('Synthetic performance workload');
    const conversation = store.createConversation(project.id, 'Synthetic long session');
    projectId = project.id; conversationId = conversation.id;
    for (let i = 0; i < options.messages; i++) {
      store.addMessage(projectId, conversationId, i % 2 ? 'assistant' : 'user', `Synthetic message ${i}`);
    }
  } finally { store.close(); }
  for (let i = 0; i < options.starts; i++) {
    const fresh = await start(join(directory, `fresh-${i}.sqlite`));
    samples['startup.freshDatabase']!.push(fresh.elapsed);
    await stop();
    const existing = await start(database);
    samples['startup.existingDatabase']!.push(existing.elapsed);
    if (i === options.starts - 1) {
      await measure(existing.origin, 'http.health', '/health');
      await measure(existing.origin, 'http.messages', `/v1/projects/${projectId}/conversations/${conversationId}/messages?limit=50`);
      await measure(existing.origin, 'http.events', `/v1/projects/${projectId}/events/history?limit=50`);
    }
    await stop();
  }
  const result = evaluateStartupBudgets(samples, options);
  const environment = { platform: process.platform, arch: arch(), node: process.version, cpu: cpus()[0]?.model ?? 'unknown',
    logicalCpus: cpus().length, totalMemoryBytes: totalmem() };
  let comparison: ReturnType<typeof compareStartupBenchmark> | undefined;
  let regression: ReturnType<typeof evaluateStartupRegression> | undefined;
  if (options.baseline) {
    if (statSync(options.baseline).size > 1024 * 1024) throw new Error('INCOMPATIBLE_STARTUP_BENCHMARK_BASELINE');
    let baseline: unknown;
    try { baseline = JSON.parse(readFileSync(options.baseline, 'utf8')); } catch { throw new Error('INCOMPATIBLE_STARTUP_BENCHMARK_BASELINE'); }
    comparison = compareStartupBenchmark(baseline, options, environment, result.metrics);
    if (options.maxRegressionPercent !== undefined) {
      regression = evaluateStartupRegression(comparison, result.metrics, options.maxRegressionPercent, options.regressionFloorMs ?? 0);
    }
  }
  const { baseline: _baselinePath, ...workload } = options;
  process.stdout.write(JSON.stringify({ schemaVersion: 1, generatedAt: new Date().toISOString(), workload,
    environment, ...result, ...(comparison ? { comparison, comparisonNote: 'Positive deltas indicate slower timings.' } : {}),
    ...(regression ? { regression, passed: result.passed && regression.passed } : {}),
    notes: ['Production API process with isolated synthetic databases; fresh database startup does not flush OS caches.',
      'HTTP timings include complete response body. No browser, inference, voice, or UI rendering is measured.',
      'Startup uses 25 ms readiness polling; small startup sample counts limit percentile precision.'] }, null, 2) + '\n');
  if (!result.passed || regression?.passed === false) process.exitCode = 1;
} finally {
  await stop();
  if (dirname(resolve(directory)) !== resolve(tmpdir()) || !/^echa-startup-benchmark-[A-Za-z0-9]+$/u.test(basename(directory))) {
    throw new Error('BENCHMARK_TEMP_DIRECTORY_INVALID');
  }
  rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
