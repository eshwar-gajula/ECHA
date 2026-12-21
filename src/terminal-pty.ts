import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { isTerminalGitPolicy, terminalGitEnvironment } from './terminal-git-env.js';

/** The trusted helper is built with the application. Never resolve it from PATH. */
export function terminalPtyExecutable(): string | undefined {
  if (process.platform !== 'win32') return undefined;
  const packaged = resolve(process.cwd(), 'native', 'terminal-pty', 'bin', 'echa-terminal-pty.exe');
  const development = resolve(process.cwd(), 'native', 'terminal-pty', 'target', 'debug', 'echa-terminal-pty.exe');
  return [packaged, development].find(path => existsSync(path));
}

let cachedGitPolicy: { path: string; identity: string; supported: boolean } | undefined;

/** Older helpers can still serve ungoverned PTY sessions. Governed Git
 * sessions require an explicit, bounded capability response from the helper. */
export function supportsTerminalGitPolicy(
  probe?: (path: string) => { status: number | null; stdout: string },
  helper = terminalPtyExecutable()
): boolean {
  if (!helper) return false;
  try {
    const stat = lstatSync(helper);
    if (!stat.isFile() || stat.isSymbolicLink()) return false;
    const identity = [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
    if (!probe && cachedGitPolicy?.path === helper && cachedGitPolicy.identity === identity) return cachedGitPolicy.supported;
    const runProbe = probe ?? (path => {
      const result = spawnSync(path, ['--capabilities-v1'], { encoding: 'utf8', windowsHide: true,
        timeout: 1500, maxBuffer: 4096, stdio: ['ignore', 'pipe', 'ignore'],
        env: { SystemRoot: process.env.SystemRoot ?? '', TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '' } });
      return { status: result.status, stdout: result.stdout ?? '' };
    });
    const result = runProbe(helper);
    let supported = false;
    if (result.status === 0 && Buffer.byteLength(result.stdout, 'utf8') <= 4096) {
      const value: unknown = JSON.parse(result.stdout);
      supported = !!value && typeof value === 'object' && Object.keys(value).length === 3 &&
        'type' in value && value.type === 'capabilities' && 'version' in value && value.version === 1 &&
        'gitPolicy' in value && value.gitPolicy === true;
    }
    if (!probe) cachedGitPolicy = { path: helper, identity, supported };
    return supported;
  } catch { return false; }
}

let cachedJobPolicy: { path: string; identity: string; supported: boolean } | undefined;

/** A separate probe for the non-PTY, kill-on-close Windows job mode. */
export function terminalJobExecutable(): string | undefined {
  const helper = terminalPtyExecutable();
  if (!helper) return undefined;
  try {
    const stat = lstatSync(helper);
    if (!stat.isFile() || stat.isSymbolicLink()) return undefined;
    const identity = [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
    if (cachedJobPolicy?.path === helper && cachedJobPolicy.identity === identity) return cachedJobPolicy.supported ? helper : undefined;
    const result = spawnSync(helper, ['--job-capabilities-v1'], { encoding: 'utf8', windowsHide: true, timeout: 1500,
      maxBuffer: 4096, stdio: ['ignore', 'pipe', 'ignore'],
      env: { SystemRoot: process.env.SystemRoot ?? '', TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '' } });
    if (result.status !== 0) { cachedJobPolicy = { path: helper, identity, supported: false }; return undefined; }
    const response: unknown = JSON.parse(result.stdout);
    const supported = !!response && typeof response === 'object' && Object.keys(response).length === 3 &&
        'type' in response && response.type === 'job-capabilities' && 'version' in response && response.version === 1 &&
        'killOnClose' in response && response.killOnClose === true;
    cachedJobPolicy = { path: helper, identity, supported };
    return supported ? helper : undefined;
  } catch { return undefined; }
}

export type PtyTransport = {
  child: ChildProcessWithoutNullStreams;
  write(input: string): boolean;
  stop(): boolean;
  resize(cols: number, rows: number): void;
  exitCode(): number | undefined;
};

export function startTerminalPty(executable: string, args: readonly string[], cwd: string,
  onOutput: (data: Buffer) => void, onFailure: () => void,
  environment?: Readonly<Record<string, string>>): PtyTransport | undefined {
  const helper = terminalPtyExecutable();
  if (!helper) return undefined;
  const gitPolicy = isTerminalGitPolicy(executable, args, cwd, environment);
  if (environment && Object.keys(environment).length && !gitPolicy) throw new Error('SESSION_PTY_ENVIRONMENT_UNSUPPORTED');
  if (gitPolicy && !supportsTerminalGitPolicy()) throw new Error('SESSION_PTY_POLICY_UNSUPPORTED');
  // Pass a mode flag only. The native helper constructs the fixed policy from
  // its cwd and never receives caller-provided environment variables.
  const child = spawn(helper, [...(gitPolicy ? ['--git-policy-v1'] : []), executable, cwd, ...args], { cwd, shell: false, windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '',
      TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '' } });
  const decoder = new StringDecoder('utf8');
  let pending = '';
  let failed = false;
  let exitCode: number | undefined;
  const fail = () => { if (!failed) { failed = true; onFailure(); } };
  child.stdout.on('data', (chunk: Buffer) => {
    pending += decoder.write(chunk);
    if (pending.length > 32_768) { fail(); return; }
    for (;;) {
      const end = pending.indexOf('\n');
      if (end < 0) break;
      const line = pending.slice(0, end); pending = pending.slice(end + 1);
      try {
        const frame = JSON.parse(line) as { type?: string; data?: string; code?: number };
        if (frame.type === 'output' && typeof frame.data === 'string' && frame.data.length <= 5500 &&
            /^[A-Za-z0-9+/]*={0,2}$/u.test(frame.data)) onOutput(Buffer.from(frame.data, 'base64'));
        else if (frame.type === 'error') fail();
        else if (frame.type === 'exit' && Number.isSafeInteger(frame.code) && frame.code! >= 0) exitCode = frame.code;
        else if (frame.type !== 'ready') fail();
      } catch { fail(); }
    }
  });
  child.stderr.on('data', fail);
  const send = (frame: object) => child.stdin.write(JSON.stringify(frame) + '\n');
  return { child, exitCode: () => exitCode, stop: () => send({ type: 'stop' }), write: input => send({ type: 'input', data: Buffer.from(input, 'utf8').toString('base64') }),
    resize: (cols, rows) => {
      if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 2 || cols > 500 || rows < 2 || rows > 200) {
        throw new Error('INVALID_TERMINAL_SIZE');
      }
      if (!send({ type: 'resize', cols, rows })) throw new Error('SESSION_BACKPRESSURE');
    } };
}
