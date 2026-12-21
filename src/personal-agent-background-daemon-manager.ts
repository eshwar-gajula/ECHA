import { spawn, type ChildProcess } from 'node:child_process';
import { isIP } from 'node:net';
import { isAbsolute, resolve } from 'node:path';
import type { Store, PersonalAgentDaemonStatus } from './storage.js';

const systemEnvironmentKeys = [
  'PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA'
];

function isLoopbackOllamaUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^\[|\]$/gu, '').toLowerCase();
    const ipVersion = isIP(host);
    const loopback = host === 'localhost' || host.endsWith('.localhost') ||
      (ipVersion === 4 && host.startsWith('127.')) || (ipVersion === 6 && host === '::1');
    return url.protocol === 'http:' && loopback && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}

export function personalAgentDaemonEnvironment(source: NodeJS.ProcessEnv, databasePath: string): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {};
  for (const key of systemEnvironmentKeys) if (source[key] !== undefined) environment[key] = source[key];
  environment.ECHA_DB_PATH = resolve(databasePath);
  if (source.ECHA_LOCAL_INFERENCE_COORDINATOR_DB !== undefined) {
    if (!isAbsolute(source.ECHA_LOCAL_INFERENCE_COORDINATOR_DB)) throw new Error('INVALID_LOCAL_COORDINATOR_OPTIONS');
    environment.ECHA_LOCAL_INFERENCE_COORDINATOR_DB = source.ECHA_LOCAL_INFERENCE_COORDINATOR_DB;
  }
  if (source.ECHA_OLLAMA_URL !== undefined) {
    if (!isLoopbackOllamaUrl(source.ECHA_OLLAMA_URL)) throw new Error('BACKGROUND_OLLAMA_URL_MUST_BE_LOOPBACK');
    environment.ECHA_OLLAMA_URL = source.ECHA_OLLAMA_URL;
  }
  if (source.ECHA_LOCAL_MODEL_CAPABILITIES !== undefined && source.ECHA_LOCAL_MODEL_CAPABILITIES.length <= 16_384) {
    environment.ECHA_LOCAL_MODEL_CAPABILITIES = source.ECHA_LOCAL_MODEL_CAPABILITIES;
  }
  // Forward only bounded native generation settings. The child validates their values.
  for (const key of ['ECHA_OLLAMA_NATIVE_OPTIONS', 'ECHA_OLLAMA_CONTEXT_TOKENS', 'ECHA_OLLAMA_KEEP_ALIVE_SECONDS',
    'ECHA_OLLAMA_MAX_OUTPUT_TOKENS', 'ECHA_OLLAMA_CPU_FALLBACK']) {
    if (source[key] !== undefined && /^\d{1,6}$/u.test(source[key]!)) environment[key] = source[key];
  }
  return environment;
}

export type PersonalAgentDaemonLauncher = () => ChildProcess;

export class PersonalAgentBackgroundDaemonManager {
  private child: ChildProcess | undefined;
  private startOperation: Promise<PersonalAgentDaemonStatus> | undefined;
  private startupController: AbortController | undefined;
  private readonly stoppingChildren = new WeakSet<ChildProcess>();
  private monitor: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly store: Store, private readonly launch: PersonalAgentDaemonLauncher,
    private readonly startupTimeoutMs = 8_000) {
    if (!Number.isSafeInteger(startupTimeoutMs) || startupTimeoutMs < 100 || startupTimeoutMs > 60_000) {
      throw new Error('INVALID_BACKGROUND_DAEMON_START_TIMEOUT');
    }
  }

  status(): PersonalAgentDaemonStatus {
    return this.store.getPersonalAgentDaemonStatus();
  }

  async setEnabled(enabled: boolean): Promise<PersonalAgentDaemonStatus> {
    this.store.setPersonalAgentDaemonEnabled(enabled);
    if (!enabled) {
      this.startupController?.abort();
      this.startupController = undefined;
      this.startOperation = undefined;
      return this.stopOwnedChild();
    }
    return this.startIfEnabled(true);
  }

  async startIfEnabled(explicitRetry = false): Promise<PersonalAgentDaemonStatus> {
    this.ensureMonitor();
    if (!this.store.personalAgentDaemonEnabled()) return this.status();
    if (this.startOperation) return this.startOperation;
    this.store.recoverExpiredPersonalAgentDaemonLease();
    const status = this.status();
    if (status.running) return status;
    if (status.errorCode && !explicitRetry) return status;
    this.store.reconcileInterruptedExecution();
    const controller = new AbortController();
    this.startupController = controller;
    const operation = (this.child && this.child.exitCode === null && this.child.signalCode === null
      ? this.waitForStarted(this.child, controller.signal) : this.launchAndWait(controller.signal))
      .finally(() => {
        if (this.startOperation === operation) this.startOperation = undefined;
        if (this.startupController === controller) this.startupController = undefined;
      });
    this.startOperation = operation;
    return operation;
  }

  private async launchAndWait(signal: AbortSignal): Promise<PersonalAgentDaemonStatus> {
    let child: ChildProcess;
    try { child = this.launch(); }
    catch {
      this.store.recordPersonalAgentDaemonStartupError('BACKGROUND_DAEMON_LAUNCH_FAILED');
      throw new Error('BACKGROUND_DAEMON_LAUNCH_FAILED');
    }
    this.child = child;
    child.unref();
    child.once('exit', () => {
      if (this.child === child) this.child = undefined;
      if (this.stoppingChildren.has(child)) return;
      try {
        if (!this.store.personalAgentDaemonEnabled()) return;
        if (typeof child.pid === 'number' && Number.isSafeInteger(child.pid)) {
          this.store.failPersonalAgentDaemonProcess(child.pid, 'BACKGROUND_DAEMON_PROCESS_EXITED');
        }
      } catch { /* If local storage is unavailable, leave the durable lease for startup recovery. */ }
    });
    child.once('error', () => {
      if (this.child === child) this.child = undefined;
      if (this.stoppingChildren.has(child)) return;
      try { this.store.recordPersonalAgentDaemonStartupError('BACKGROUND_DAEMON_PROCESS_FAILED'); }
      catch { /* If local storage is unavailable, leave lease recovery to the next healthy startup. */ }
    });
    return this.waitForStarted(child, signal);
  }

  private async waitForStarted(child: ChildProcess, signal: AbortSignal): Promise<PersonalAgentDaemonStatus> {
    const deadline = Date.now() + this.startupTimeoutMs;
    while (Date.now() < deadline) {
      if (signal.aborted || !this.store.personalAgentDaemonEnabled()) return this.status();
      const status = this.status();
      if (status.running) return status;
      if (child.exitCode !== null || child.signalCode !== null) {
        this.store.recordPersonalAgentDaemonStartupError('BACKGROUND_DAEMON_EXITED_BEFORE_HEALTHY');
        throw new Error('BACKGROUND_DAEMON_EXITED_BEFORE_HEALTHY');
      }
      await new Promise<void>(resolve => {
        const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
        const timer = setTimeout(done, 150);
        signal.addEventListener('abort', done, { once: true });
        if (signal.aborted) done();
      });
    }
    if (signal.aborted || !this.store.personalAgentDaemonEnabled()) return this.status();
    this.stoppingChildren.add(child);
    child.kill('SIGTERM');
    this.store.recordPersonalAgentDaemonStartupError('BACKGROUND_DAEMON_START_TIMEOUT');
    throw new Error('BACKGROUND_DAEMON_START_TIMEOUT');
  }

  private async stopOwnedChild(): Promise<PersonalAgentDaemonStatus> {
    const child = this.child;
    if (child && child.exitCode === null && child.signalCode === null) {
      this.stoppingChildren.add(child);
      this.child = undefined;
      child.kill('SIGTERM');
    }
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline) {
      const status = this.status();
      if (!status.running) return status;
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    return this.status();
  }

  dispose(): void {
    if (this.monitor) clearInterval(this.monitor);
    this.monitor = undefined;
  }

  private ensureMonitor(): void {
    if (this.monitor) return;
    this.monitor = setInterval(() => {
      try {
        if (this.store.personalAgentDaemonEnabled() && !this.status().running && !this.status().errorCode) {
          void this.startIfEnabled().catch(() => {});
        }
      } catch { /* A transient local database failure must not escape the background monitor. */ }
    }, 3_000);
    this.monitor.unref();
  }
}

export function nodePersonalAgentDaemonLauncher(options: {
  entryPath: string;
  isTypeScriptSource: boolean;
  databasePath: string;
  environment?: NodeJS.ProcessEnv;
}): PersonalAgentDaemonLauncher {
  const entryPath = resolve(options.entryPath);
  const args = options.isTypeScriptSource ? ['--import', 'tsx', entryPath] : [entryPath];
  return () => spawn(process.execPath, args, {
    cwd: process.cwd(), env: personalAgentDaemonEnvironment(options.environment ?? process.env, options.databasePath),
    stdio: 'ignore', windowsHide: true, detached: true
  });
}
