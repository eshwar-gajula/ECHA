import { spawn } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep, win32 } from 'node:path';
import { terminalJobExecutable } from './terminal-pty.js';

export type CommandPolicy = {
  root: string;
  commands: Readonly<Record<string, { executable: string; allowedArgs: (args: readonly string[]) => boolean }>>;
  timeoutMs?: number;
  outputBytes?: number;
  /** PTY behavior requires explicit authorization because it changes stream semantics. */
  transport?: 'conpty' | 'pipes';
  /** Recheck revocable project authority immediately before process creation. */
  beforeSpawn?: () => void;
  /** Validate the canonical cwd before spawning a governed command. */
  validateCwd?: (cwd: string, signal: AbortSignal) => Promise<void>;
  /** Additional fixed environment values selected by trusted command policy. */
  environment?: Readonly<Record<string, string>> | ((cwd: string) => Readonly<Record<string, string>>);
};
export type CommandRequest = { command: string; args: string[]; cwd?: string };
export type CommandResult = { exitCode: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string; durationMs: number; timedOut: boolean; cancelled: boolean; outputTruncated: boolean; terminationUncertain: boolean };
export type TerminalOutcome = 'uncertain' | 'cancelled' | 'timed-out' | 'output-capped' | 'succeeded' | 'failed';
export function terminalOutcome(result: Pick<CommandResult, 'exitCode' | 'timedOut' | 'cancelled' | 'outputTruncated' | 'terminationUncertain'>): TerminalOutcome {
  if (result.terminationUncertain) return 'uncertain';
  if (result.cancelled) return 'cancelled';
  if (result.timedOut) return 'timed-out';
  if (result.outputTruncated) return 'output-capped';
  return result.exitCode === 0 ? 'succeeded' : 'failed';
}
export type CommandAudit = (entry: { command: string; args: string[]; cwd: string; result?: CommandResult; error?: string }) => void;

export async function runBoundedCommand(policy: CommandPolicy, request: CommandRequest, signal: AbortSignal, audit?: CommandAudit): Promise<CommandResult> {
  const command = policy.commands[request.command];
  if (!Object.hasOwn(policy.commands, request.command) || !command || !/^[a-z][a-z0-9._-]*$/i.test(request.command) ||
      !Array.isArray(request.args) || request.args.length > 64 || request.args.some(arg => typeof arg !== 'string' || arg.length > 4096 || arg.includes('\0')) ||
      !command.allowedArgs(request.args) || !isAbsolute(command.executable)) throw new Error('COMMAND_DENIED');
  const timeoutMs = Math.min(Math.max(policy.timeoutMs ?? 30_000, 1), 300_000);
  const outputBytes = Math.min(Math.max(policy.outputBytes ?? 65_536, 1), 1_048_576);
  const root = await realpath(policy.root);
  const cwd = await realpath(resolve(root, request.cwd ?? '.'));
  const rel = relative(root, cwd);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('COMMAND_CWD_OUTSIDE_WORKSPACE');
  if (signal.aborted) throw signal.reason ?? new Error('COMMAND_CANCELLED');
  await policy.validateCwd?.(cwd, signal);
  signal.throwIfAborted();
  policy.beforeSpawn?.();
  const start = Date.now();
  const jobHelper = process.platform === 'win32' ? terminalJobExecutable() : undefined;
  const child = spawn(jobHelper ?? command.executable, jobHelper ? ['--job-run-v1', command.executable, cwd, ...request.args] : request.args,
    { cwd, shell: false, windowsHide: true, detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '',
      ...(typeof policy.environment === 'function' ? policy.environment(cwd) : policy.environment) } });
  let stdout: Buffer<ArrayBufferLike> = Buffer.alloc(0); let stderr: Buffer<ArrayBufferLike> = Buffer.alloc(0); let outputTruncated = false; let timedOut = false; let cancelled = false;
  let terminationUncertain = false, terminating = false;
  let watchdog: NodeJS.Timeout | undefined;
  let forceClose: (() => void) | undefined;
  let terminationDone: Promise<void> | undefined;
  let finishTermination: (() => void) | undefined;
  let killer: ReturnType<typeof spawn> | undefined;
  const terminate = () => {
    if (terminating) return;
    terminating = true;
    // Descendants can retain the output pipes after the direct child exits.
    // Bound the wait even when the OS cannot confirm tree termination.
    watchdog = setTimeout(() => {
      terminationUncertain = true;
      child.stdout.destroy(); child.stderr.destroy(); child.unref();
      killer?.kill();
      finishTermination?.();
      forceClose?.();
    }, 2000);
    if (!child.pid) return;
    if (jobHelper) {
      // Terminate the owned helper handle. Its non-inheritable Windows job
      // closes with it and terminates all processes in the job. No PID lookup.
      if (!child.kill('SIGKILL')) terminationUncertain = true;
    } else if (process.platform === 'win32') {
      if (child.exitCode !== null || child.signalCode !== null) { terminationUncertain = true; return; }
      const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT;
      if (!systemRoot || !win32.isAbsolute(systemRoot)) { terminationUncertain = true; child.kill(); return; }
      terminationDone = new Promise<void>(resolveDone => { finishTermination = resolveDone; });
      killer = spawn(win32.join(systemRoot, 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'],
        { stdio: 'ignore', windowsHide: true });
      killer.on('error', () => { terminationUncertain = true; child.kill(); finishTermination?.(); });
      killer.on('close', code => {
        if (code !== 0) { terminationUncertain = true; if (child.exitCode === null) child.kill(); }
        finishTermination?.();
      });
    } else {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { if (child.exitCode === null) child.kill('SIGKILL'); }
    }
  };
  const onAbort = () => { cancelled = true; terminate(); };
  signal.addEventListener('abort', onAbort, { once: true });
  if (signal.aborted) onAbort();
  const timer = setTimeout(() => { timedOut = true; terminate(); }, timeoutMs);
  const collect = (chunk: Buffer, current: Buffer): Buffer => {
    const available = Math.max(0, outputBytes - stdout.length - stderr.length);
    if (chunk.length > available) { outputTruncated = true; terminate(); }
    return available ? Buffer.concat([current, chunk.subarray(0, available)]) : current;
  };
  child.stdout.on('data', (chunk: Buffer) => { stdout = collect(chunk, stdout); });
  child.stderr.on('data', (chunk: Buffer) => { stderr = collect(chunk, stderr); });
  try {
    const outcome = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((accept, reject) => {
      forceClose = () => accept({ code: null, signal: null });
      child.once('error', reject);
      child.once('close', (code, processSignal) => accept({ code, signal: processSignal }));
    });
    // On Windows the direct child can close before taskkill has confirmed tree
    // termination. Keep the watchdog active until both have settled.
    if (terminationDone) await terminationDone;
    const result: CommandResult = { exitCode: outcome.code, signal: outcome.signal, stdout: stdout.toString('utf8'), stderr: stderr.toString('utf8'), durationMs: Date.now() - start, timedOut, cancelled, outputTruncated, terminationUncertain };
    audit?.({ command: request.command, args: request.args, cwd, result });
    return result;
  } catch (error) {
    audit?.({ command: request.command, args: request.args, cwd, error: error instanceof Error ? error.message : 'COMMAND_FAILED' });
    throw error;
  } finally { clearTimeout(timer); if (watchdog) clearTimeout(watchdog); signal.removeEventListener('abort', onAbort); }
}
