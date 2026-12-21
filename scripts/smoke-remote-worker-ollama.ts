import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { validateRemoteOllamaConfig } from '../src/remote-worker-ollama.js';
import { Store } from '../src/storage.js';

// Explicit opt-in only. --check validates arguments without starting services.
const [mode, executableArg, model] = process.argv.slice(2);
if (!['--run', '--check'].includes(mode ?? '') || !executableArg || !isAbsolute(executableArg) || !model ||
    process.argv.length !== 5 || process.platform !== 'win32') {
  console.error('Usage on Windows: pnpm exec tsx scripts/smoke-remote-worker-ollama.ts --run|--check <absolute-ollama-exe> <installed-model>');
  process.exit(2);
}
let executable: string;
try {
  validateRemoteOllamaConfig({ origin: 'http://127.0.0.1:11434', model });
  executable = await realpath(executableArg);
  if (!(await stat(executable)).isFile() || !/\\ollama\.exe$/iu.test(executable)) throw new Error();
} catch {
  console.error('INVALID_SMOKE_CONFIGURATION');
  process.exit(2);
}
if (mode === '--check') { console.log('Configuration valid. No services started.'); process.exit(0); }

async function freePort() {
  const socket = createServer();
  await new Promise<void>((resolve, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', resolve); });
  const address = socket.address();
  if (!address || typeof address === 'string') throw new Error('PORT_UNAVAILABLE');
  await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  return address.port;
}

// Limit inherited variables so the test processes do not receive unrelated credentials.
const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(?:PATH|SYSTEMROOT|WINDIR|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|PROGRAMDATA|COMSPEC|OLLAMA_MODELS)$/iu.test(key)));
async function stopOwned(child: ChildProcess | undefined) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  await promisify(execFile)('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 10_000 });
  for (let i = 0; i < 50 && child.exitCode === null && child.signalCode === null; i++) await delay(100);
  if (child.exitCode === null && child.signalCode === null) throw new Error('OWNED_PROCESS_CLEANUP_FAILED');
}

const directory = await mkdtemp(join(tmpdir(), 'echa-live-remote-worker-'));
let ollama: ChildProcess | undefined, worker: ChildProcess | undefined;
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let stage = 'startup', workerCode = '', failed = false;
try {
  const port = await freePort(), origin = 'http://127.0.0.1:' + port;
  ollama = spawn(executable, ['serve'], { env: { ...inherited, OLLAMA_HOST: '127.0.0.1:' + port, OLLAMA_NO_CLOUD: '1' },
    stdio: 'ignore', windowsHide: true });
  let spawnFailed = false;
  ollama.on('error', () => { spawnFailed = true; });
  let status: { cloud?: { disabled?: boolean } } | undefined;
  for (let i = 0; i < 150; i++) {
    if (spawnFailed || ollama.exitCode !== null) throw new Error('OLLAMA_START_FAILED');
    try {
      const response = await fetch(origin + '/api/status', { signal: AbortSignal.timeout(500), redirect: 'error' });
      if (response.ok) { status = await response.json() as typeof status; break; }
    } catch { /* Wait for the owned server to start. */ }
    await delay(100);
  }
  if (status?.cloud?.disabled !== true || ollama.exitCode !== null) throw new Error('CLOUD_DISABLED_STATUS_UNAVAILABLE');
  stage = 'api';
  store = new Store(join(directory, 'worker.db'));
  app = createApi(store, randomBytes(32).toString('hex'));
  server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  const localServer = server;
  if (!localServer.address()) await new Promise<void>((resolve, reject) => {
    localServer.once('listening', resolve); localServer.once('error', reject);
  });
  const address = localServer.address();
  if (!address || typeof address === 'string') throw new Error('API_START_FAILED');
  const workers = new RemoteWorkers(store), project = store.createProject('Isolated worker verification');
  const identity = workers.register(project.id, 'Local verification', 120);
  const job = workers.enqueue(project.id, 'The release includes a local search index. The team will verify the installer on Windows before publishing.', 'live-local-test');
  stage = 'worker';
  worker = spawn(process.execPath, ['--import', 'tsx', 'src/remote-worker-main.ts'], {
    cwd: process.cwd(), env: { ...inherited, ECHA_WORKER_ENDPOINT: 'http://127.0.0.1:' + address.port,
      ECHA_WORKER_TOKEN: identity.token, ECHA_WORKER_PROCESSOR: 'ollama', ECHA_WORKER_OLLAMA_ORIGIN: origin,
      ECHA_WORKER_OLLAMA_MODEL: model }, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true
  });
  worker.on('error', () => { workerCode = 'WORKER_START_FAILED'; });
  worker.stderr?.on('data', (bytes: Buffer) => {
    const code = bytes.toString().trim();
    if (/^[A-Z0-9_]{1,80}$/u.test(code)) workerCode = code;
  });
  let row: ReturnType<RemoteWorkers['jobs']>[number] | undefined;
  for (let i = 0; i < 750; i++) {
    row = workers.jobs(project.id).find(item => item.id === job.id);
    if (row?.state === 'completed') break;
    if (workerCode === 'WORKER_START_FAILED' || worker.exitCode !== null) throw new Error(workerCode || 'WORKER_EXITED');
    await delay(100);
  }
  if (row?.state !== 'completed' || typeof row.result !== 'string' || !row.result.trim() || row.result.length > 4000) {
    throw new Error('JOB_NOT_COMPLETED');
  }
  console.log(JSON.stringify({ passed: true, realOllama: true, cloudDisabled: true, realWorkerCli: true,
    realHttpApi: true, sqliteState: row.state, summaryCharacters: row.result.length }));
} catch (error) {
  failed = true;
  const code = error instanceof Error && /^[A-Z0-9_]{1,80}$/u.test(error.message) ? error.message : 'SMOKE_FAILED';
  console.error(JSON.stringify({ passed: false, stage, reason: code }));
} finally {
  for (const child of [worker, ollama]) {
    try { await stopOwned(child); } catch { failed = true; console.error('OWNED_PROCESS_CLEANUP_FAILED'); }
  }
  try {
    if (server) {
      if ('closeAllConnections' in server) server.closeAllConnections();
      const localServer = server;
      await new Promise<void>(resolve => localServer.close(() => resolve()));
    }
    app?.dispose(); store?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch { failed = true; console.error('TEMP_CLEANUP_FAILED'); }
}
if (failed) process.exitCode = 1;
