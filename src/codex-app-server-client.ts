import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { StringDecoder } from 'node:string_decoder';
import { codexAppServerEnvironment, type CodexAppServerSpawn } from './codex-app-server.js';
import type { Privacy } from './models.js';
import { assertWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';

export type CodexRequestId = string | number;
export type CodexServerRequest = { id: CodexRequestId; method: 'item/commandExecution/requestApproval' | 'item/fileChange/requestApproval'; params: Record<string, unknown> };
export type CodexServerNotification = { method: string; params?: unknown };
export type CodexConnectionOptions = {
  privacy: Privacy;
  workspaceIdentity: WorkspaceDirectoryIdentity;
  environment?: NodeJS.ProcessEnv;
  spawnProcess?: CodexAppServerSpawn;
  timeoutMs?: number;
  serverRequestTimeoutMs?: number;
  signal?: AbortSignal;
};
export type CodexRequestOptions = { timeoutMs?: number; signal?: AbortSignal };

const MAX_MESSAGE_BYTES = 2 * 1024 * 1024;
const MAX_BUFFERED_PROTOCOL_BYTES = 4 * 1024 * 1024;
const MAX_PENDING_REQUESTS = 32;
const MAX_PENDING_SERVER_REQUESTS = 32;
const MAX_SERVER_REQUEST_IDS = 10_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const MAX_REQUEST_TIMEOUT_MS = 120_000;
const DEFAULT_SERVER_REQUEST_TIMEOUT_MS = 120_000;

type PendingRequest = { id: CodexRequestId; method: string; resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout; signal?: AbortSignal; abort?: () => void; settled: boolean };
type PendingServerRequest = { request: CodexServerRequest; timer: NodeJS.Timeout };

function outcomeUnknown(code: string, requestId: CodexRequestId, method: string): Error {
  return Object.assign(new Error(code), { requestId, method, outcomeUnknown: true as const });
}

function boundedTimeout(value: number | undefined, fallback: number): number {
  return Number.isSafeInteger(value) ? Math.max(100, Math.min(MAX_REQUEST_TIMEOUT_MS, value!)) : fallback;
}

function idKey(id: CodexRequestId): string {
  return typeof id + ':' + String(id);
}

function isRequestId(value: unknown): value is CodexRequestId {
  return typeof value === 'string' || (typeof value === 'number' && Number.isSafeInteger(value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function boundedText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length <= maxLength && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(value);
}

function safeApprovalParams(method: CodexServerRequest['method'], value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value) || !boundedText(value.threadId, 128) || !boundedText(value.turnId, 128) ||
      !boundedText(value.itemId, 128) || !Number.isSafeInteger(value.startedAtMs)) return undefined;
  const safe: Record<string, unknown> = { threadId: value.threadId, turnId: value.turnId, itemId: value.itemId, startedAtMs: value.startedAtMs };
  if (value.reason !== undefined && value.reason !== null) {
    if (!boundedText(value.reason, 2_048)) return undefined;
    safe.reason = value.reason;
  }
  if (method === 'item/commandExecution/requestApproval') {
    if (!['command', 'humanCommand', 'writeStdin'].includes(String(value.kind)) ||
        !Object.hasOwn(value, 'environmentId') ||
        (value.environmentId !== null && !boundedText(value.environmentId, 128))) return undefined;
    safe.kind = value.kind;
    safe.environmentId = value.environmentId;
    if (value.approvalId !== undefined) {
      if (value.approvalId !== null && !boundedText(value.approvalId, 128)) return undefined;
      safe.approvalId = value.approvalId;
    }
    if (value.command !== undefined) {
      if (value.command !== null && !boundedText(value.command, 8_192)) return undefined;
      safe.command = value.command;
    }
    if (value.cwd !== undefined) {
      if (value.cwd !== null && !boundedText(value.cwd, 2_048)) return undefined;
      safe.cwd = value.cwd;
    }
    if (value.networkApprovalContext !== undefined && value.networkApprovalContext !== null) {
      if (!isRecord(value.networkApprovalContext) || !boundedText(value.networkApprovalContext.host, 255) ||
          !['http', 'https', 'socks5Tcp', 'socks5Udp'].includes(String(value.networkApprovalContext.protocol))) return undefined;
      safe.networkApprovalContext = Object.freeze({ host: value.networkApprovalContext.host, protocol: value.networkApprovalContext.protocol });
    }
  } else {
    if (value.grantRoot !== undefined && value.grantRoot !== null) return undefined;
  }
  return safe;
}

/** JSONL client for the public local Codex App Server stdio transport. */
export class CodexAppServerClient extends EventEmitter {
  private readonly decoder = new StringDecoder('utf8');
  private readonly pending = new Map<string, PendingRequest>();
  private readonly pendingServerRequests = new Map<string, PendingServerRequest>();
  private readonly seenServerRequestIds = new Set<string>();
  private readonly closedPromise: Promise<void>;
  private resolveClosed!: () => void;
  private failed?: string;
  private buffer = '';
  private nextRequestId = 1;
  private closed = false;

  private constructor(private readonly child: ChildProcess, private readonly serverRequestTimeoutMs: number) {
    super();
    this.closedPromise = new Promise(resolve => { this.resolveClosed = resolve; });
    child.stdout!.on('data', chunk => this.consume(typeof chunk === 'string' ? chunk : this.decoder.write(chunk)));
    child.stdout!.once('error', () => this.fail('CODEX_PROTOCOL_STREAM_FAILED'));
    child.stdin!.once('error', () => this.fail('CODEX_PROTOCOL_WRITE_FAILED'));
    child.once('error', () => this.fail('CODEX_APP_SERVER_LAUNCH_FAILED'));
    child.once('close', (code, signal) => {
      this.closed = true;
      this.resolveClosed();
      const reason = code === 0 ? 'CODEX_APP_SERVER_CLOSED' : 'CODEX_APP_SERVER_EXITED';
      this.rejectPending(reason);
      this.clearPendingServerRequests();
      this.emitSafely('close', { code, signal });
    });
  }

  static async connect(options: CodexConnectionOptions): Promise<CodexAppServerClient> {
    options.signal?.throwIfAborted();
    if (options.privacy !== 'cloud-assisted') throw new Error('CODEX_REQUIRES_CLOUD_ASSISTED');
    await assertWorkspaceDirectoryIdentity(options.workspaceIdentity);
    let child: ChildProcess;
    try {
      child = (options.spawnProcess ?? spawn)(process.platform === 'win32' ? 'codex.exe' : 'codex', ['app-server', '--stdio'], {
        cwd: options.workspaceIdentity.path,
        env: codexAppServerEnvironment(options.environment),
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore']
      });
    } catch {
      throw new Error('CODEX_APP_SERVER_LAUNCH_FAILED');
    }
    if (!child.stdin || !child.stdout) {
      try { child.kill(); } catch { /* The child may have already exited. */ }
      throw new Error('CODEX_APP_SERVER_LAUNCH_FAILED');
    }
    const client = new CodexAppServerClient(child, boundedTimeout(options.serverRequestTimeoutMs, DEFAULT_SERVER_REQUEST_TIMEOUT_MS));
    try {
      await assertWorkspaceDirectoryIdentity(options.workspaceIdentity);
      await client.request('initialize', {
        clientInfo: { name: 'echa', title: 'ECHA', version: '0.1.0' },
        capabilities: { experimentalApi: false }
      }, { timeoutMs: options.timeoutMs, signal: options.signal });
      client.notify('initialized', {});
      return client;
    } catch (error) {
      await client.close().catch(() => {});
      throw error instanceof Error ? error : new Error('CODEX_INITIALIZE_FAILED');
    }
  }

  request(method: string, params: unknown, options: CodexRequestOptions = {}): Promise<unknown> {
    if (this.failed) return Promise.reject(new Error(this.failed));
    if (this.closed) return Promise.reject(new Error('CODEX_APP_SERVER_CLOSED'));
    if (!/^[a-zA-Z0-9._/-]{1,128}$/u.test(method)) return Promise.reject(new Error('CODEX_INVALID_METHOD'));
    if (options.signal?.aborted) return Promise.reject(new Error('CODEX_REQUEST_CANCELLED'));
    if (this.pending.size >= MAX_PENDING_REQUESTS) return Promise.reject(new Error('CODEX_REQUEST_LIMIT'));
    const id = this.nextRequestId++;
    const key = idKey(id);
    const timeoutMs = boundedTimeout(options.timeoutMs, DEFAULT_REQUEST_TIMEOUT_MS);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.settle(key, undefined, outcomeUnknown('CODEX_REQUEST_TIMEOUT', id, method)), timeoutMs);
      timer.unref?.();
      const abort = options.signal ? () => this.settle(key, undefined, outcomeUnknown('CODEX_REQUEST_CANCELLED', id, method)) : undefined;
      const pending: PendingRequest = { id, method, resolve, reject, timer, signal: options.signal, abort, settled: false };
      this.pending.set(key, pending);
      options.signal?.addEventListener('abort', abort!, { once: true });
      try { this.write({ id, method, params }); }
      catch { this.settle(key, undefined, new Error('CODEX_PROTOCOL_WRITE_FAILED')); }
    });
  }

  notify(method: string, params: unknown): void {
    if (!/^[a-zA-Z0-9._/-]{1,128}$/u.test(method)) throw new Error('CODEX_INVALID_METHOD');
    this.write({ method, params });
  }

  respond(request: CodexServerRequest, result: unknown): boolean {
    if (!this.isAllowedApprovalResult(request.method, result)) return false;
    if (!this.takeServerRequest(request)) return false;
    try { this.write({ id: request.id, result }); }
    catch { this.fail('CODEX_PROTOCOL_WRITE_FAILED'); return false; }
    return true;
  }

  respondWithError(request: CodexServerRequest, code: number, message: string): boolean {
    if (!this.takeServerRequest(request)) return false;
    const safeCode = Number.isSafeInteger(code) ? code : -32603;
    const safeMessage = message.replace(/[\r\n\x00-\x1f]/gu, ' ').slice(0, 160);
    try { this.write({ id: request.id, error: { code: safeCode, message: safeMessage || 'Request failed' } }); }
    catch { this.fail('CODEX_PROTOCOL_WRITE_FAILED'); return false; }
    return true;
  }

  async close(graceMs = 1_500): Promise<void> {
    if (this.closed) return;
    try { this.child.stdin?.end(); } catch { /* The stream may already be closed. */ }
    const graceful = await this.waitForClose(boundedTimeout(graceMs, 1_500));
    if (graceful || this.closed) return;
    try { this.child.kill(); } catch { /* The child may have already exited. */ }
    if (!await this.waitForClose(1_000)) throw new Error('CODEX_APP_SERVER_SHUTDOWN_FAILED');
  }

  private write(message: Record<string, unknown>): void {
    if (this.failed) throw new Error(this.failed);
    if (this.closed) throw new Error('CODEX_APP_SERVER_CLOSED');
    if (!this.child.stdin?.writable) throw new Error('CODEX_APP_SERVER_CLOSED');
    const serialized = JSON.stringify(message);
    const frame = serialized + '\n';
    const frameBytes = Buffer.byteLength(frame);
    if (frameBytes > MAX_MESSAGE_BYTES) throw new Error('CODEX_MESSAGE_TOO_LARGE');
    if (this.child.stdin.writableLength + frameBytes > MAX_BUFFERED_PROTOCOL_BYTES) {
      throw new Error('CODEX_PROTOCOL_BACKPRESSURE');
    }
    this.child.stdin.write(frame);
  }

  private consume(chunk: string): void {
    if (this.closed) return;
    this.buffer += chunk;
    if (Buffer.byteLength(this.buffer) > MAX_MESSAGE_BYTES && !this.buffer.includes('\n')) {
      this.fail('CODEX_MESSAGE_TOO_LARGE');
      return;
    }
    let newline = this.buffer.indexOf('\n');
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).replace(/\r$/u, '');
      this.buffer = this.buffer.slice(newline + 1);
      if (Buffer.byteLength(line) > MAX_MESSAGE_BYTES) {
        this.fail('CODEX_MESSAGE_TOO_LARGE');
        return;
      }
      this.consumeLine(line);
      if (this.closed) return;
      newline = this.buffer.indexOf('\n');
    }
  }

  private consumeLine(line: string): void {
    if (!line.trim()) return;
    let parsed: unknown;
    try { parsed = JSON.parse(line); }
    catch { this.fail('CODEX_PROTOCOL_INVALID'); return; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { this.fail('CODEX_PROTOCOL_INVALID'); return; }
    const message = parsed as Record<string, unknown>;
    if (typeof message.method === 'string' && 'id' in message) {
      if (!isRequestId(message.id)) { this.fail('CODEX_PROTOCOL_INVALID'); return; }
      const key = idKey(message.id);
      if (this.seenServerRequestIds.has(key)) { this.fail('CODEX_PROTOCOL_DUPLICATE_SERVER_REQUEST_ID'); return; }
      if (this.seenServerRequestIds.size >= MAX_SERVER_REQUEST_IDS) { this.fail('CODEX_PROTOCOL_SERVER_REQUEST_LIMIT'); return; }
      this.seenServerRequestIds.add(key);
      const method = message.method;
      if (method !== 'item/commandExecution/requestApproval' && method !== 'item/fileChange/requestApproval') {
        this.writeServerError(message.id, -32601, 'Unsupported server request');
        return;
      }
      const params = safeApprovalParams(method, message.params);
      if (!params) { this.writeServerError(message.id, -32602, 'Invalid approval request'); return; }
      const request = Object.freeze({ id: message.id, method, params: Object.freeze(params) }) satisfies CodexServerRequest;
      if (this.pendingServerRequests.size >= MAX_PENDING_SERVER_REQUESTS) {
        this.writeServerError(request.id, -32000, 'Too many pending approval requests');
        return;
      }
      const timer = setTimeout(() => this.respondWithError(request, -32001, 'Approval request expired'), this.serverRequestTimeoutMs);
      timer.unref?.();
      this.pendingServerRequests.set(key, { request, timer });
      if (this.listenerCount('server-request') === 1) this.emitSafely('server-request', request);
      else this.respondWithError(request, -32601, 'No approval handler is available');
      return;
    }
    if ('id' in message) {
      if (!isRequestId(message.id)) return;
      const pending = this.pending.get(idKey(message.id));
      if (!pending) return;
      if (pending.settled) {
        this.pending.delete(idKey(message.id));
        const errorCode = isRecord(message.error) && Number.isSafeInteger(message.error.code) ? message.error.code : undefined;
        this.emitSafely('late-response', { id: pending.id, method: pending.method,
          ...(message.result === undefined ? {} : { result: message.result }), ...(errorCode === undefined ? {} : { errorCode }) });
        return;
      }
      if (message.error && typeof message.error === 'object' && !Array.isArray(message.error)) {
        const error = message.error as { code?: unknown; message?: unknown };
        const errorCode = Number.isSafeInteger(error.code) ? error.code : 'UNKNOWN';
        this.settle(idKey(message.id), undefined, new Error('CODEX_RPC_ERROR_' + String(errorCode)));
      } else if ('result' in message) this.settle(idKey(message.id), message.result);
      else this.settle(idKey(message.id), undefined, new Error('CODEX_PROTOCOL_INVALID'));
      return;
    }
    if (typeof message.method === 'string') {
      this.emitSafely('notification', { method: message.method, ...(message.params === undefined ? {} : { params: message.params }) } satisfies CodexServerNotification);
      return;
    }
    this.fail('CODEX_PROTOCOL_INVALID');
  }

  private settle(key: string, value?: unknown, error?: Error): void {
    const pending = this.pending.get(key);
    if (!pending || pending.settled) return;
    clearTimeout(pending.timer);
    if (pending.signal && pending.abort) pending.signal.removeEventListener('abort', pending.abort);
    pending.settled = true;
    if (error) {
      pending.reject(error);
      if ((error as Error & { outcomeUnknown?: boolean }).outcomeUnknown) return;
      this.pending.delete(key);
    } else {
      this.pending.delete(key);
      pending.resolve(value);
    }
  }

  private async waitForClose(timeoutMs: number): Promise<boolean> {
    if (this.closed) return true;
    return new Promise(resolve => {
      const timer = setTimeout(() => resolve(false), timeoutMs);
      timer.unref?.();
      this.closedPromise.then(() => { clearTimeout(timer); resolve(true); });
    });
  }

  private rejectPending(code: string): void {
    for (const [key, pending] of this.pending) {
      if (!pending.settled) {
        clearTimeout(pending.timer);
        if (pending.signal && pending.abort) pending.signal.removeEventListener('abort', pending.abort);
        pending.settled = true;
        pending.reject(outcomeUnknown(code, pending.id, pending.method));
      }
      this.pending.delete(key);
    }
  }

  private takeServerRequest(request: CodexServerRequest): boolean {
    const key = idKey(request.id);
    const pending = this.pendingServerRequests.get(key);
    if (!pending || pending.request !== request || pending.request.method !== request.method) return false;
    clearTimeout(pending.timer);
    this.pendingServerRequests.delete(key);
    return true;
  }

  private isAllowedApprovalResult(method: CodexServerRequest['method'], value: unknown): boolean {
    if (!isRecord(value) || Object.keys(value).length !== 1 || !('decision' in value)) return false;
    if (method !== 'item/commandExecution/requestApproval' && method !== 'item/fileChange/requestApproval') return false;
    return value.decision === 'accept' || value.decision === 'decline' || value.decision === 'cancel';
  }

  private writeServerError(id: CodexRequestId, code: number, message: string): void {
    try {
      const safeCode = Number.isSafeInteger(code) ? code : -32603;
      const safeMessage = message.replace(/[\r\n\x00-\x1f]/gu, ' ').slice(0, 160);
      this.write({ id, error: { code: safeCode, message: safeMessage || 'Request failed' } });
    } catch { this.fail('CODEX_PROTOCOL_WRITE_FAILED'); }
  }

  private clearPendingServerRequests(): void {
    for (const pending of this.pendingServerRequests.values()) clearTimeout(pending.timer);
    this.pendingServerRequests.clear();
  }

  private emitSafely(event: string, ...args: unknown[]): void {
    for (const listener of this.rawListeners(event)) {
      try {
        const result = (listener as (...values: unknown[]) => unknown).apply(this, args);
        if (result && typeof (result as Promise<unknown>).then === 'function') {
          void Promise.resolve(result).catch(() => this.failClosedListener(event, args[0]));
        }
      } catch { this.failClosedListener(event, args[0]); }
    }
  }

  private failClosedListener(event: string, value: unknown): void {
    if (event !== 'server-request' || !isRecord(value) || !isRequestId(value.id) ||
        (value.method !== 'item/commandExecution/requestApproval' && value.method !== 'item/fileChange/requestApproval')) return;
    const request = value as CodexServerRequest;
    this.respondWithError(request, -32603, 'Approval handler failed');
  }

  private fail(code: string): void {
    if (this.closed || this.failed) return;
    this.failed = code;
    this.emitSafely('protocol-error', code);
    this.rejectPending(code);
    this.clearPendingServerRequests();
    try { this.child.kill(); } catch { /* The child may have already exited. */ }
  }
}
