import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { verifyIsolatedContainer } from './isolated-container-policy.js';
import { containsLikelySecretContent } from './workspace-policy.js';
import { captureWorkspaceSnapshot } from './workspace-snapshot.js';
import { prepareWorkspaceTestTsxBounded } from './workspace-test-tsx-preparation.js';
import type { NativeWorkspaceAddon, NativeWorkspaceRoot } from './native-workspace.js';
import type { WorkspaceDirectoryIdentity } from './workspace-boundary.js';

const IMAGE = 'sha256:8322617997831b4b501eb12e63ccd1b85c71adb59b4212f5835870c00c3dd7a0';
const execute = promisify(execFile);
/** Check the pinned image on the local engine without pulling or starting a container. */
export async function isolatedContainerAvailable(signal: AbortSignal): Promise<boolean> {
  signal.throwIfAborted();
  const host = process.platform === 'win32' ? 'npipe:////./pipe/dockerDesktopLinuxEngine' : 'unix:///var/run/docker.sock';
  try {
    const result = await execute('docker', ['--host', host, 'image', 'inspect', '--format', '{{.Id}}', IMAGE], {
      signal, timeout: 5000, maxBuffer: 4096, windowsHide: true,
      env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '' }
    });
    return result.stdout.trim() === IMAGE;
  } catch { signal.throwIfAborted(); return false; }
}
let running = false;
export type IsolatedTestResult = { exitCode: number | null; timedOut: boolean; files: number; tests: number; sourceFingerprint: string; truncated: boolean;
  snapshotFingerprint: string; preparationFingerprint: string; compilerVersion: string; scope: 'all' | 'selected'; selectedPaths: string[]; complete: boolean; output: string; durationMs: number };

const nodeTestPath = /\.(test|spec)\.(js|mjs|cjs|ts|tsx|mts|cts)$/iu;
const preparedTestPath = (path: string) => /\.tsx$/iu.test(path) ? path + '.mjs' : path;

// Run the Node test protocol in a separate process. A zero exit from
// `node --test empty.test.js` also occurs for an empty file, and skipped/todo
// tests do not establish that any assertion-bearing test actually ran.
// Test output is consumed as events so it cannot forge the runner's summary.
export const isolatedNodeTestProgram = `
const { run } = require('node:test');
const { resolve, relative, isAbsolute } = require('node:path');
const { inspect } = require('node:util');
const files = JSON.parse(process.argv[2]);
let passed = 0, skipped = 0, failed = false, outputBytes = 0;
const executedFiles = new Set();
function output(text) {
  if (outputBytes >= 48000) return;
  const bytes = Buffer.from(text).subarray(0, 48000 - outputBytes);
  outputBytes += bytes.length; process.stdout.write(bytes);
}
(async () => {
  for await (const event of run({ files, execArgv: ['--experimental-transform-types'] })) {
    const d = event.data;
    if (event.type === 'test:pass') {
      if (d.skip || d.todo) skipped++;
      if (!d.skip && !d.todo && d.details?.type === 'test' && d.name !== d.file && typeof d.file === 'string') {
        passed++; executedFiles.add(resolve(d.file));
      }
      output('ok ' + String(d.name).slice(0, 300) + (d.skip ? ' # SKIP' : d.todo ? ' # TODO' : '') + '\\n');
    } else if (event.type === 'test:fail') {
      if (d.todo || d.skip) skipped++;
      if (!d.todo && !d.skip) failed = true;
      output('not ok ' + String(d.name).slice(0, 300) + '\\n');
      // Include bounded failure details for local diagnosis. The host applies
      // its secret filter before returning any output to the caller.
      if (!d.todo && !d.skip && d.details?.error) {
        const error = d.details.error;
        const cause = error.cause && typeof error.cause === 'object' ? error.cause : error;
        if (typeof d.file === 'string' && Number.isSafeInteger(d.line) && d.line > 0) {
          const path = relative(process.cwd(), resolve(d.file));
          if (path && !path.startsWith('..') && !isAbsolute(path) && /^[a-zA-Z0-9_. /-]+$/.test(path)) {
            output('Location: ' + path.slice(0, 240) + ':' + d.line + '\\n');
          }
        }
        if (typeof cause.message === 'string') output('Failure: ' + cause.message.slice(0, 2048) + '\\n');
        if (cause.code === 'ERR_ASSERTION' && Object.hasOwn(cause, 'actual') && Object.hasOwn(cause, 'expected')) {
          const format = value => inspect(value, { depth: 2, maxArrayLength: 12, maxStringLength: 256, customInspect: false, getters: false }).slice(0, 512);
          output('Actual: ' + format(cause.actual) + '; expected: ' + format(cause.expected) + '\\n');
        }
      }
    } else if (event.type === 'test:stdout' || event.type === 'test:stderr') {
      output(String(d.message).slice(0, 4096));
    } else if (event.type === 'test:summary' && !d.success) failed = true;
  }
  const complete = files.every(file => executedFiles.has(resolve(file)));
  output('ECHA executed passing tests: ' + passed + '\\n');
  if (skipped) output('ECHA skipped or todo tests: ' + skipped + '\\n');
  process.exitCode = failed ? 1 : passed > 0 && complete && skipped === 0 ? 0 : 3;
})().catch(() => { process.exitCode = 2; });
`;

/** Validate exact test paths before any execution or snapshot lookup. */
export function validIsolatedTestPaths(paths: unknown): paths is string[] {
  return Array.isArray(paths) && paths.length >= 1 && paths.length <= 16 &&
    paths.every(path => typeof path === 'string' && path.length <= 240 && /^[a-zA-Z0-9_. /-]+$/u.test(path) &&
      !path.split('/').some(part => !part || part === '.' || part === '..') && nodeTestPath.test(path)) &&
    new Set(paths).size === paths.length;
}

/** Select exact, case-sensitive paths from the captured snapshot. No globs or command arguments. */
export function selectIsolatedNodeTests(files: Readonly<Record<string, string>>, selectedPaths?: readonly string[]) {
  const available = Object.keys(files).filter(path => nodeTestPath.test(path)).sort();
  if (selectedPaths === undefined) {
    if (!available.length) throw new Error('ISOLATED_TESTS_NOT_FOUND');
    return { scope: 'all' as const, paths: available };
  }
  if (!validIsolatedTestPaths(selectedPaths)) {
    throw new Error('INVALID_ISOLATED_TEST_SELECTION');
  }
  if (selectedPaths.some(path => !available.includes(path))) throw new Error('ISOLATED_TEST_NOT_IN_SNAPSHOT');
  return { scope: 'selected' as const, paths: [...selectedPaths].sort() };
}

/** Scope is part of the evidence identity. A selected run cannot impersonate a full run. */
export function isolatedTestFingerprint(snapshotFingerprint: string, selection: ReturnType<typeof selectIsolatedNodeTests>, preparationFingerprint?: string): string {
  if (preparationFingerprint !== undefined) {
    if (!/^[a-f0-9]{64}$/u.test(preparationFingerprint)) throw new Error('INVALID_TEST_PREPARATION_FINGERPRINT');
    return createHash('sha256').update(JSON.stringify(['echa-prepared-node-tests-v1', snapshotFingerprint,
      preparationFingerprint, selection.scope, selection.paths])).digest('hex');
  }
  if (selection.scope === 'all') return snapshotFingerprint;
  return createHash('sha256').update(JSON.stringify(['echa-selected-node-tests-v1', snapshotFingerprint, selection.paths])).digest('hex');
}

/** Construct the exact bounded payload and receipt identity sent to Docker.
 * This stage never executes workspace code on the host. */
export async function prepareIsolatedTestPayload(files: Readonly<Record<string, string>>, snapshotFingerprint: string,
  signal: AbortSignal, selectedPaths?: readonly string[]) {
  const selection = selectIsolatedNodeTests(files, selectedPaths);
  const preparation = await prepareWorkspaceTestTsxBounded(files, signal);
  signal.throwIfAborted();
  const sourceFingerprint = isolatedTestFingerprint(snapshotFingerprint, selection, preparation.fingerprint);
  // TSX test sources are emitted as .tsx.mjs by the bounded preparation worker.
  // Keep original paths in evidence and send the exact prepared paths to Node.
  const testFiles = selection.paths.map(preparedTestPath);
  if (testFiles.some(path => !Object.hasOwn(preparation.files, path))) throw new Error('ISOLATED_TEST_NOT_IN_SNAPSHOT');
  const payload = JSON.stringify({ files: preparation.files, tests: testFiles });
  if (Buffer.byteLength(payload) > 16_000_000) throw new Error('ISOLATED_RUNNER_INPUT_LIMIT');
  return { selection, sourceFingerprint, preparationFingerprint: preparation.fingerprint, compilerVersion: preparation.compilerVersion, payload };
}

// This program runs inside the container. The snapshot is the only host data supplied.
// No project command, package script or host directory is passed to Docker.
const containerProgram = `
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; if (input.length > 16000000) process.exit(2); });
process.stdin.on('end', () => {
  const payload = JSON.parse(input);
  const files = payload.files;
  for (const [name, content] of Object.entries(files)) {
    if (!/^[a-zA-Z0-9_. /-]+$/.test(name) || name.split('/').some(p => !p || p === '.' || p === '..') || typeof content !== 'string') process.exit(2);
    const target = path.join('/workspace', name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, { flag: 'wx' });
  }
  const tests = payload.tests;
  if (!Array.isArray(tests) || tests.length > 128 || new Set(tests).size !== tests.length ||
      tests.some(name => typeof name !== 'string' || !Object.hasOwn(files, name) ||
        !/\\.(test|spec)\\.(js|mjs|cjs|ts|mts|cts|tsx\\.mjs)$/i.test(name))) process.exit(2);
  if (!tests.length) process.exit(2);
  fs.writeFileSync('/tmp/echa-test-runner.cjs', ${JSON.stringify(isolatedNodeTestProgram)}, { flag: 'wx' });
  const result = cp.spawnSync(process.execPath, ['/tmp/echa-test-runner.cjs', JSON.stringify(tests)], {
    cwd: '/workspace', encoding: 'utf8', timeout: 25000, maxBuffer: 65536,
    env: { PATH: process.env.PATH, HOME: '/tmp', NODE_ENV: 'test' }
  });
  if (result.error && result.error.code === 'ETIMEDOUT') process.exit(124);
  if (result.error) process.exit(125);
  process.stdout.write((result.stdout || '') + (result.stderr || ''));
  process.exitCode = result.status === null ? 125 : result.status;
});
`;

async function docker(args: string[], signal: AbortSignal, input?: string): Promise<{ code: number | null; output: string }> {
  signal.throwIfAborted();
  const host = process.platform === 'win32' ? 'npipe:////./pipe/dockerDesktopLinuxEngine' : 'unix:///var/run/docker.sock';
  return new Promise((resolve, reject) => {
    const child = spawn('docker', ['--host', host, ...args], { windowsHide: true, shell: false,
      stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '',
        TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '' } });
    let output = '', bytes = 0;
    const collect = (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 80_000) { child.kill(); return; }
      output += chunk.toString('utf8');
    };
    child.stdout.on('data', collect); child.stderr.on('data', collect);
    child.stdin.on('error', () => {});
    const abort = () => child.kill();
    signal.addEventListener('abort', abort, { once: true });
    child.once('error', () => { signal.removeEventListener('abort', abort); reject(new Error('ISOLATED_RUNNER_UNAVAILABLE')); });
    child.once('close', code => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) reject(signal.reason);
      else if (bytes > 80_000) reject(new Error('ISOLATED_RUNNER_OUTPUT_LIMIT'));
      else resolve({ code, output });
    });
    if (signal.aborted) abort();
    child.stdin.end(input);
  });
}

type DockerCommand = (args: string[], signal: AbortSignal) => Promise<{ code: number | null; output: string }>;

/** Remove only a container whose random name and ownership label both match. */
export async function cleanupOwnedTestContainer(name: string, createAcknowledged: boolean, command: DockerCommand): Promise<'removed' | 'absent' | 'uncertain'> {
  if (!/^echa-test-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(name)) return 'uncertain';
  const signal = AbortSignal.timeout(10_000);
  try {
    const inspected = await command(['inspect', '--format', '{{.Id}} {{index .Config.Labels "echa.test-owner"}}', name], signal);
    if (inspected.code !== 0) {
      // A failed creation can still be in flight on the daemon after the client
      // was interrupted. Only an acknowledged creation makes absence definitive.
      const absent = inspected.output.trim() === `Error: No such object: ${name}` ||
        inspected.output.trim() === `Error response from daemon: No such container: ${name}`;
      return createAcknowledged && absent ? 'absent' : 'uncertain';
    }
    const [id, owner, ...extra] = inspected.output.trim().split(/\s+/u);
    if (!id || !/^[0-9a-f]{64}$/u.test(id) || owner !== name || extra.length) return 'uncertain';
    // Names can be reassigned between inspect and remove. Remove by immutable ID.
    const removed = await command(['rm', '-f', id], signal);
    return removed.code === 0 ? 'removed' : 'uncertain';
  } catch { return 'uncertain'; }
}

export class IsolatedRunnerCleanupError extends Error {
  constructor(readonly operationError: unknown, readonly containerName: string) {
    super('ISOLATED_RUNNER_CLEANUP_UNCERTAIN', { cause: operationError });
    this.name = 'IsolatedRunnerCleanupError';
  }
}

/** Runs only discovered Node test files in an ephemeral container with no host mounts or network. */
export async function runIsolatedWorkspaceTests(identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot,
  addon: NativeWorkspaceAddon, signal: AbortSignal, selectedPaths?: readonly string[], onDispatch?: () => void): Promise<IsolatedTestResult> {
  if (running) throw new Error('ISOLATED_RUNNER_BUSY');
  running = true;
  const started = Date.now(), name = 'echa-test-' + randomUUID();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
  let createAttempted = false, createAcknowledged = false;
  let operationError: unknown;
  try {
    const snapshot = await captureWorkspaceSnapshot(identity, capability, addon, deadline, 'node-tests');
    const { files, count, truncated, fingerprint: snapshotFingerprint } = snapshot;
    const { selection, sourceFingerprint, preparationFingerprint, compilerVersion, payload } =
      await prepareIsolatedTestPayload(files, snapshotFingerprint, deadline, selectedPaths);
    const tests = selection.paths.length;
    // The caller may recheck revocable authorization immediately before Docker
    // receives the request. Preparation has no external side effects.
    onDispatch?.();
    createAttempted = true;
    const create = await docker(['create', '--pull=never', '--name', name, '--label', 'echa.test-owner=' + name, '-i', '--network', 'none', '--read-only',
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--user', '10001:10001', '--pids-limit', '64',
      '--memory', '512m', '--cpus', '1', '--tmpfs', '/workspace:rw,noexec,nosuid,size=32m,uid=10001,gid=10001,mode=0700',
      '--tmpfs', '/tmp:rw,noexec,nosuid,size=32m,uid=10001,gid=10001,mode=0700',
      '--entrypoint', 'node', IMAGE, '-e', containerProgram], deadline);
    if (create.code !== 0) throw new Error('ISOLATED_RUNNER_UNAVAILABLE');
    createAcknowledged = true;
    const containerId = create.output.trim();
    if (!/^[a-f0-9]{64}$/u.test(containerId)) throw new Error('ISOLATED_RUNNER_UNAVAILABLE');
    const inspection = await docker(['inspect', '--type', 'container', '--format', '{{json .}}', containerId], deadline);
    let configuration: unknown;
    try { configuration = JSON.parse(inspection.output); } catch { throw new Error('ISOLATED_RUNNER_UNAVAILABLE'); }
    if (inspection.code !== 0 || !verifyIsolatedContainer(configuration, { id: containerId, name, image: IMAGE, program: containerProgram })) {
      throw new Error('ISOLATED_RUNNER_UNAVAILABLE');
    }
    deadline.throwIfAborted();
    // Permission may have been revoked while Docker created or inspected the
    // container. Starting it executes workspace code, so authorize again.
    onDispatch?.();
    deadline.throwIfAborted();
    // Use the inspected immutable ID so name reassignment cannot change the target.
    const result = await docker(['start', '-a', '-i', containerId], deadline, payload);
    // A passing container run is evidence for the captured snapshot only.
    // Recheck before publishing it as current workspace verification.
    const current = await captureWorkspaceSnapshot(identity, capability, addon, deadline, 'node-tests');
    deadline.throwIfAborted();
    if (current.fingerprint !== snapshotFingerprint) throw new Error('WORKSPACE_TESTS_CHANGED');
    // Output is untrusted test data. Avoid persisting likely credentials or host paths.
    const cleanOutput = result.output.replace(/[^\x09\x0a\x0d\x20-\x7e]/gu, '');
    const output = cleanOutput.slice(0, 16000);
    return { exitCode: result.code, timedOut: result.code === 124, files: count, tests, sourceFingerprint, snapshotFingerprint,
      preparationFingerprint, compilerVersion,
      scope: selection.scope, selectedPaths: selection.scope === 'selected' ? selection.paths : [],
      complete: selection.scope === 'all' && !truncated && cleanOutput.length <= 16000 && result.code === 0,
      truncated: truncated || cleanOutput.length > 16000,
      output: containsLikelySecretContent(cleanOutput) ? '[Output withheld because it may contain a secret.]' : output,
      durationMs: Date.now() - started };
  } catch (error) {
    operationError = error instanceof Error && error.name === 'TimeoutError'
      ? new Error('ISOLATED_RUNNER_TIMEOUT', { cause: error }) : error;
    throw operationError;
  } finally {
    // Never report a successful run if cleanup could not be confirmed.
    const cleanup = createAttempted ? await cleanupOwnedTestContainer(name, createAcknowledged, docker) : 'absent';
    running = false;
    if (cleanup === 'uncertain') throw new IsolatedRunnerCleanupError(operationError, name);
  }
}
