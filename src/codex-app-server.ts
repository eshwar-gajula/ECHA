import { spawn, type ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';

export type CodexAppServerStatus =
  | { available: true; version?: string; transport: 'stdio'; inferenceStarted: false }
  | { available: false; reason: 'CODEX_NOT_FOUND' | 'INITIALIZE_TIMEOUT' | 'INITIALIZE_FAILED' | 'PROTOCOL_INVALID' | 'CANCELLED'; transport: 'stdio'; inferenceStarted: false };

export type CodexAppServerSpawn = (command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; shell: false; windowsHide: true; stdio: ['pipe', 'pipe', 'ignore'] }) => ChildProcess;
type ProbeOptions = { signal?: AbortSignal; timeoutMs?: number; environment?: NodeJS.ProcessEnv; spawnProcess?: CodexAppServerSpawn };

const environmentAllowlist = ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH', 'HOME', 'CODEX_HOME'] as const;
const MAX_PROTOCOL_LINE_BYTES = 64 * 1024;
const MAX_PROBE_TIMEOUT_MS = 15_000;

/** Only the environment needed to launch Codex and locate its user profile crosses the process boundary. */
export function codexAppServerEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of environmentAllowlist) {
    const value = source[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

function safeVersion(value: unknown): string | undefined {
  return typeof value === 'string' && /^[\w.+-]{1,64}$/u.test(value) ? value : undefined;
}

/** Initialize the local stdio protocol only; this does not create a thread or send workspace/task data. */
export async function probeCodexAppServer(options: ProbeOptions = {}): Promise<CodexAppServerStatus> {
  const { signal } = options;
  if (signal?.aborted) return { available: false, reason: 'CANCELLED', transport: 'stdio', inferenceStarted: false };
  const timeoutMs = Number.isSafeInteger(options.timeoutMs) ? Math.max(250, Math.min(options.timeoutMs!, MAX_PROBE_TIMEOUT_MS)) : 8_000;
  const command = process.platform === 'win32' ? 'codex.exe' : 'codex';
  let child: ChildProcess;
  try {
    child = (options.spawnProcess ?? spawn)(command, ['app-server', '--stdio'], {
      cwd: process.cwd(), env: codexAppServerEnvironment(options.environment), shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']
    });
  } catch {
    return { available: false, reason: 'CODEX_NOT_FOUND', transport: 'stdio', inferenceStarted: false };
  }
  if (!child.stdout || !child.stdin) {
    child.kill();
    return { available: false, reason: 'INITIALIZE_FAILED', transport: 'stdio', inferenceStarted: false };
  }

  return new Promise(resolve => {
    const decoder = new StringDecoder('utf8');
    let buffer = '';
    let initialized = false;
    let version: string | undefined;
    let outcome: CodexAppServerStatus | undefined;
    let closed = false;
    const finish = (result: CodexAppServerStatus, terminate: boolean) => {
      if (outcome) return;
      outcome = result;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (terminate && !closed) {
        try { child.kill(); } catch { /* The process may already have exited. */ }
      }
    };
    const onAbort = () => finish({ available: false, reason: 'CANCELLED', transport: 'stdio', inferenceStarted: false }, true);
    const timer = setTimeout(() => finish({ available: false, reason: 'INITIALIZE_TIMEOUT', transport: 'stdio', inferenceStarted: false }, true), timeoutMs);
    timer.unref?.();
    signal?.addEventListener('abort', onAbort, { once: true });
    const consume = (line: string) => {
      if (outcome || !line.trim()) return;
      let message: unknown;
      try { message = JSON.parse(line); }
      catch { finish({ available: false, reason: 'PROTOCOL_INVALID', transport: 'stdio', inferenceStarted: false }, true); return; }
      if (!message || typeof message !== 'object' || Array.isArray(message)) return;
      const response = message as { id?: unknown; result?: unknown; error?: unknown };
      if (response.id !== 1) return;
      if (response.error || !response.result || typeof response.result !== 'object' || Array.isArray(response.result)) {
        finish({ available: false, reason: 'INITIALIZE_FAILED', transport: 'stdio', inferenceStarted: false }, true);
        return;
      }
      const result = response.result as { serverInfo?: { version?: unknown } };
      version = safeVersion(result.serverInfo?.version);
      initialized = true;
      try {
        child.stdin!.write(JSON.stringify({ method: 'initialized', params: {} }) + '\n');
        child.stdin!.end();
      } catch {
        finish({ available: false, reason: 'INITIALIZE_FAILED', transport: 'stdio', inferenceStarted: false }, true);
      }
    };
    child.stdout!.on('data', (chunk: Buffer | string) => {
      if (outcome) return;
      buffer += typeof chunk === 'string' ? chunk : decoder.write(chunk);
      if (Buffer.byteLength(buffer) > MAX_PROTOCOL_LINE_BYTES && !buffer.includes('\n')) {
        finish({ available: false, reason: 'PROTOCOL_INVALID', transport: 'stdio', inferenceStarted: false }, true);
        return;
      }
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/u, '');
        buffer = buffer.slice(newline + 1);
        if (Buffer.byteLength(line) > MAX_PROTOCOL_LINE_BYTES) {
          finish({ available: false, reason: 'PROTOCOL_INVALID', transport: 'stdio', inferenceStarted: false }, true);
          return;
        }
        consume(line);
        newline = buffer.indexOf('\n');
      }
    });
    child.once('error', (error: NodeJS.ErrnoException) => {
      finish({ available: false, reason: error.code === 'ENOENT' ? 'CODEX_NOT_FOUND' : 'INITIALIZE_FAILED', transport: 'stdio', inferenceStarted: false }, true);
    });
    child.stdout!.once('error', () => finish({ available: false, reason: 'INITIALIZE_FAILED', transport: 'stdio', inferenceStarted: false }, true));
    child.once('close', code => {
      closed = true;
      if (outcome) { resolve(outcome); return; }
      if (initialized && code === 0) resolve({ available: true, ...(version ? { version } : {}), transport: 'stdio', inferenceStarted: false });
      else resolve({ available: false, reason: 'INITIALIZE_FAILED', transport: 'stdio', inferenceStarted: false });
    });
    child.stdin!.on('error', () => finish({ available: false, reason: 'INITIALIZE_FAILED', transport: 'stdio', inferenceStarted: false }, true));
    child.stdin!.write(`${JSON.stringify({ id: 1, method: 'initialize', params: { clientInfo: { name: 'echa', title: 'ECHA', version: '0.1.0' } } })}\n`);
  });
}
