import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { TerminalSessionEvent, TerminalSessionState } from './storage.js';
import type { CommandPolicy, CommandRequest } from './terminal.js';
import { startTerminalPty, terminalPtyExecutable, type PtyTransport } from './terminal-pty.js';
import { isTerminalGitPolicy } from './terminal-git-env.js';

export type SessionEvent = TerminalSessionEvent;
export type SessionSnapshot = { id: string; command: string; cwd: string; transport?: 'conpty' | 'pipes'; state: TerminalSessionState; exitCode: number | null; signal: NodeJS.Signals | null; outputTruncated: boolean; events: SessionEvent[] };
export type TerminalSessionPersistence = {
  ownerId: string;
  create(input: { id: string; command: string; cwd: string; ownerId: string }): void;
  append(id: string, event: SessionEvent): void;
  setState(id: string, state: Exclude<TerminalSessionState, 'starting'>,
    result: { exitCode: number | null; signal: string | null; outputTruncated: boolean }, event: SessionEvent): void;
};
type StopReason = 'CANCELLED' | 'TIMEOUT' | 'OUTPUT_LIMIT' | 'PTY_FAILED';
type Session = { child: ChildProcessWithoutNullStreams; pty?: PtyTransport; snapshot: SessionSnapshot; timer: NodeJS.Timeout;
  expires: NodeJS.Timeout | null; sequence: number; stopReason?: StopReason; watchdog?: NodeJS.Timeout; detachAbort?: () => void };

/** A helper process exit is not a confirmed PTY child exit without its protocol receipt. */
export function terminalCloseOutcome(pty: boolean, receipt: number | undefined, code: number | null,
  stopReason?: StopReason): { code: number | null; state: 'exited' | 'interrupted'; text: string } {
  if (pty && receipt === undefined) return { code: null, state: 'interrupted', text: 'PTY_EXIT_UNCONFIRMED' };
  if (stopReason) return { code: pty ? receipt! : code, state: pty ? 'exited' : 'interrupted',
    text: pty ? 'STOPPED_AFTER_' + stopReason : 'TERMINATION_UNCERTAIN' };
  return { code: pty ? receipt! : code, state: 'exited', text: 'EXITED' };
}

/** Bounded interactive sessions. The command policy is checked before either transport starts. */
export class TerminalSessions {
  private readonly sessions = new Map<string, Session>();
  private starting = 0;
  private disposed = false;
  constructor(private readonly policy: CommandPolicy, private readonly maxSessions = 4, private readonly retentionMs = 60_000,
    private readonly persistence?: TerminalSessionPersistence) {}

  async start(request: CommandRequest, signal?: AbortSignal): Promise<SessionSnapshot> {
    if (this.disposed) throw new Error('SESSION_MANAGER_DISPOSED');
    const activeCount = [...this.sessions.values()].filter(session => ['starting', 'running'].includes(session.snapshot.state)).length;
    if (activeCount + this.starting >= this.maxSessions) throw new Error('SESSION_LIMIT');
    // Reserve before the first asynchronous filesystem operation. A burst of
    // requests must share the same limit as already-running sessions.
    this.starting++;
    try { return await this.startReserved(request, signal); }
    finally { this.starting--; }
  }

  private async startReserved(request: CommandRequest, signal?: AbortSignal): Promise<SessionSnapshot> {
    const allowed = this.policy.commands[request.command];
    if (!Object.hasOwn(this.policy.commands, request.command) || !allowed || !isAbsolute(allowed.executable) ||
      !Array.isArray(request.args) || request.args.length > 64 || request.args.some(arg => typeof arg !== 'string' || arg.length > 4096 || arg.includes('\0')) ||
      !allowed.allowedArgs(request.args)) throw new Error('COMMAND_DENIED');
    signal?.throwIfAborted();
    if (this.policy.transport === 'conpty' && !terminalPtyExecutable()) throw new Error('SESSION_PTY_UNAVAILABLE');
    const root = await realpath(this.policy.root);
    const cwd = await realpath(resolve(root, request.cwd ?? '.'));
    if (this.disposed) throw new Error('SESSION_MANAGER_DISPOSED');
    signal?.throwIfAborted();
    const rel = relative(root, cwd);
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('COMMAND_CWD_OUTSIDE_WORKSPACE');
    if (this.policy.validateCwd) {
      // Validation is part of startup admission. Disposal or cancellation while
      // it runs must prevent process creation after the check returns.
      const validationSignal = signal ?? new AbortController().signal;
      await this.policy.validateCwd(cwd, validationSignal);
      validationSignal.throwIfAborted();
      if (this.disposed) throw new Error('SESSION_MANAGER_DISPOSED');
    }
    const environment = typeof this.policy.environment === 'function' ? this.policy.environment(cwd) : this.policy.environment;
    // ConPTY can reconstruct the exact Git policy. Never silently drop or
    // forward any other environment supplied by a command policy.
    if (this.policy.transport === 'conpty' && environment && Object.keys(environment).length &&
        !isTerminalGitPolicy(allowed.executable, request.args, cwd, environment)) throw new Error('SESSION_PTY_ENVIRONMENT_UNSUPPORTED');
    this.policy.beforeSpawn?.();
    const id = randomUUID();
    const snapshot: SessionSnapshot = { id, command: request.command, cwd, state: 'starting', exitCode: null, signal: null, outputTruncated: false, events: [] };
    this.persistence?.create({ id, command: request.command, cwd, ownerId: this.persistence.ownerId });
    const limit = Math.min(Math.max(this.policy.outputBytes ?? 65_536, 1), 1_048_576);
    let bytes = 0;
    let session!: Session;
    const timer = setTimeout(() => this.requestStop(session, 'TIMEOUT'), Math.min(Math.max(this.policy.timeoutMs ?? 30_000, 1), 300_000));
    const decoders = { stdout: new StringDecoder('utf8'), stderr: new StringDecoder('utf8') };
    const collect = (stream: 'stdout' | 'stderr', chunk: Buffer) => {
      const remaining = Math.max(0, limit - bytes);
      bytes += Math.min(remaining, chunk.length);
      if (remaining) {
        const text = decoders[stream].write(chunk.subarray(0, remaining));
        if (text) this.push(session, stream, text);
      }
      if (chunk.length > remaining && !snapshot.outputTruncated) { snapshot.outputTruncated = true; this.requestStop(session, 'OUTPUT_LIMIT'); }
    };
    const pty = this.policy.transport === 'conpty' ? startTerminalPty(allowed.executable, request.args, cwd,
      chunk => { if (session) collect('stdout', chunk); }, () => { if (session) this.requestStop(session, 'PTY_FAILED'); }, environment) : undefined;
    if (this.policy.transport === 'conpty' && !pty) { clearTimeout(timer); throw new Error('SESSION_PTY_UNAVAILABLE'); }
    const child = pty?.child ?? spawn(allowed.executable, request.args, { cwd, shell: false, windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '', ...environment } });
    snapshot.transport = pty ? 'conpty' : 'pipes';
    session = { child, pty, snapshot, timer, expires: null, sequence: 0 };
    this.sessions.set(snapshot.id, session);
    this.push(session, 'state', 'STARTING');
    this.transition(session, 'running', null, null, 'RUNNING');
    if (!pty) {
      child.stdout.on('data', chunk => collect('stdout', chunk as Buffer));
      child.stderr.on('data', chunk => collect('stderr', chunk as Buffer));
    }
    child.stdin.on('error', () => {});
    child.once('error', () => this.finish(snapshot.id, null, null, 'failed', 'SPAWN_FAILED'));
    child.once('close', (code, processSignal) => {
      for (const stream of ['stdout', 'stderr'] as const) {
        const text = decoders[stream].end();
        if (text && !snapshot.outputTruncated && ['starting', 'running'].includes(snapshot.state)) this.push(session, stream, text);
      }
      const outcome = terminalCloseOutcome(Boolean(pty), pty?.exitCode(), code, session.stopReason);
      this.finish(snapshot.id, outcome.code, processSignal, outcome.state, outcome.text);
    });
    if (signal) {
      const abort = () => this.requestStop(session, 'CANCELLED');
      session.detachAbort = () => signal.removeEventListener('abort', abort);
      if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true });
    }
    return this.get(snapshot.id);
  }

  private push(session: Session, stream: SessionEvent['stream'], text: string): void {
    if (session.sequence >= 4095 && (session.snapshot.state === 'starting' || session.snapshot.state === 'running')) {
      clearTimeout(session.timer);
      this.transition(session, 'interrupted', null, null, 'EVENT_LIMIT');
      this.killOwnedChild(session);
      return;
    }
    const event = { sequence: ++session.sequence, stream, text, at: new Date().toISOString() };
    try { this.persistence?.append(session.snapshot.id, event); }
    catch {
      session.snapshot.outputTruncated = true;
      session.snapshot.events.push({ ...event, stream: 'state', text: 'PERSISTENCE_FAILURE' });
      this.requestStop(session, 'CANCELLED');
      return;
    }
    session.snapshot.events.push(event);
  }

  private transition(session: Session, state: Exclude<TerminalSessionState, 'starting'>,
    exitCode: number | null, signal: NodeJS.Signals | null, text: string): void {
    const event = { sequence: session.sequence + 1, stream: 'state' as const, text, at: new Date().toISOString() };
    const result = { exitCode, signal, outputTruncated: session.snapshot.outputTruncated };
    try { this.persistence?.setState(session.snapshot.id, state, result, event); }
    catch {
      session.snapshot.state = 'interrupted'; session.snapshot.exitCode = null; session.snapshot.signal = null;
      session.snapshot.outputTruncated = true;
      session.snapshot.events.push({ ...event, text: 'PERSISTENCE_FAILURE' });
      this.killOwnedChild(session);
      return;
    }
    session.sequence = event.sequence;
    session.snapshot.state = state; session.snapshot.exitCode = exitCode; session.snapshot.signal = signal;
    session.snapshot.events.push(event);
  }

  write(id: string, input: string): void {
    const session = this.sessions.get(id);
    if (!session || session.snapshot.state !== 'running' || session.stopReason) throw new Error('SESSION_NOT_RUNNING');
    if (typeof input !== 'string' || Buffer.byteLength(input, 'utf8') > 4096 || input.includes('\0')) throw new Error('INVALID_SESSION_INPUT');
    if (!(session.pty ? session.pty.write(input) : session.child.stdin.write(input))) throw new Error('SESSION_BACKPRESSURE');
  }

  resize(id: string, cols: number, rows: number): void {
    const session = this.sessions.get(id);
    if (!session || session.snapshot.state !== 'running' || session.stopReason) throw new Error('SESSION_NOT_RUNNING');
    if (!session.pty) throw new Error('SESSION_PTY_UNAVAILABLE');
    session.pty.resize(cols, rows);
  }

  get(id: string, after = 0): SessionSnapshot {
    const session = this.sessions.get(id);
    if (!session) throw new Error('SESSION_NOT_FOUND');
    if (!Number.isSafeInteger(after) || after < 0) throw new Error('INVALID_CURSOR');
    return { ...session.snapshot, events: session.snapshot.events.filter(event => event.sequence > after) };
  }

  stop(id: string): void {
    const session = this.sessions.get(id);
    if (!session || session.snapshot.state !== 'running') return;
    this.requestStop(session, 'CANCELLED');
  }

  private killOwnedChild(session: Session): void {
    // The ConPTY helper owns a kill-on-close Windows job containing its
    // descendants. Kill the owned process handle without resolving taskkill
    // through PATH or issuing a delayed kill against a numeric PID.
    if (session.child.exitCode === null && session.child.signalCode === null) session.child.kill('SIGKILL');
  }

  private requestStop(session: Session, reason: StopReason): void {
    if (!['starting', 'running'].includes(session.snapshot.state) || session.stopReason) return;
    session.stopReason = reason;
    clearTimeout(session.timer);
    this.push(session, 'state', reason);
    // A ConPTY helper must report the child exit before we can confirm it.
    // Ask it to stop through its control protocol while it still owns the job.
    if (!session.pty || reason === 'PTY_FAILED' || !session.pty.stop()) this.killOwnedChild(session);
    session.watchdog = setTimeout(() => {
      // Descendants can retain pipes after the direct child exits. Bound the
      // wait and record uncertainty when termination cannot be confirmed.
      this.killOwnedChild(session);
      session.child.stdout.destroy(); session.child.stderr.destroy(); session.child.stdin.destroy();
      session.child.unref();
      this.finish(session.snapshot.id, null, null, 'interrupted', 'TERMINATION_UNCERTAIN');
    }, 2000);
  }

  private finish(id: string, code: number | null, signal: NodeJS.Signals | null, state: 'exited' | 'failed' | 'interrupted' = 'exited', text = 'EXITED'): void {
    const session = this.sessions.get(id);
    if (!session || !['starting', 'running'].includes(session.snapshot.state)) return;
    clearTimeout(session.timer);
    if (session.watchdog) clearTimeout(session.watchdog);
    session.detachAbort?.();
    if (state === 'exited' && session.stopReason === 'PTY_FAILED') { state = 'failed'; text = 'PTY_FAILED'; }
    this.transition(session, state, code, signal, text);
    session.expires = setTimeout(() => this.sessions.delete(id), this.retentionMs);
    session.expires.unref();
  }

  dispose(): void {
    this.disposed = true;
    for (const session of this.sessions.values()) {
      clearTimeout(session.timer);
      if (session.watchdog) clearTimeout(session.watchdog);
      session.detachAbort?.();
      if (session.snapshot.state === 'starting' || session.snapshot.state === 'running') {
        this.transition(session, 'interrupted', null, null, 'INTERRUPTED_ON_SHUTDOWN');
        this.killOwnedChild(session);
      }
      if (session.expires) clearTimeout(session.expires);
    }
    this.sessions.clear();
  }
}
