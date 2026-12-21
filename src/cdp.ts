import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { BrowserMultipartExpectation } from './browser-upload.js';

export type CdpEvent = { method: string; params: Record<string, unknown>; sessionId?: string };
export type CdpConnectionCloseReason = 'remote-close' | 'transport-error' | 'local-close' | 'browser-terminated';
export type CdpPageUnavailableReason = 'page-crashed' | 'target-crashed' | 'target-detached' | 'inspector-detached';
type Pending = { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void; timer: NodeJS.Timeout; signal?: AbortSignal; abort?: () => void };

const SUPPORTED_CDP_PROTOCOL_VERSION = '1.3';
const MAX_VERSION_METADATA_BYTES = 16 * 1024;
const MAX_PROTOCOL_DESCRIPTOR_BYTES = 8 * 1024 * 1024;
const REQUIRED_CDP_DOMAINS = ['Browser', 'Fetch', 'Network', 'Page', 'Runtime', 'Target'] as const;
const REQUIRED_CDP_COMMANDS = [
  'Browser.close', 'Browser.setDownloadBehavior',
  'Fetch.continueRequest', 'Fetch.enable', 'Fetch.failRequest',
  'Network.enable', 'Network.setBypassServiceWorker',
  'Page.createIsolatedWorld', 'Page.enable', 'Page.getFrameTree', 'Page.handleJavaScriptDialog', 'Page.navigate',
  'Runtime.callFunctionOn', 'Runtime.enable', 'Runtime.evaluate', 'Runtime.getProperties',
  'Runtime.releaseObject', 'Runtime.releaseObjectGroup',
  'Target.attachToTarget', 'Target.closeTarget', 'Target.createTarget'
] as const;
const REQUIRED_CDP_EVENTS = [
  'Browser.downloadWillBegin', 'Fetch.requestPaused', 'Network.loadingFailed', 'Network.loadingFinished',
  'Network.requestWillBeSent', 'Network.responseReceived', 'Page.javascriptDialogOpening'
] as const;

export type CdpJavaScriptDialogType = 'alert' | 'confirm' | 'prompt' | 'beforeunload' | 'unknown';

type CdpProtocolCapabilities = {
  domains: ReadonlySet<string>;
  commands: ReadonlySet<string>;
  events: ReadonlySet<string>;
  version: string;
};

export type CdpBrowserProduct = 'Chrome' | 'Edge' | 'Chromium';
type CdpBrowserMetadata = {
  browserProduct: CdpBrowserProduct;
  browserVersion: string;
  protocolVersion: string;
  webSocketDebuggerUrl: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseProtocolNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === 'string' && /^(?:0|[1-9]\d{0,2})$/.test(value)) return Number(value);
  return undefined;
}

function isLoopbackHostname(hostname: string): boolean {
  return ['127.0.0.1', 'localhost', '[::1]'].includes(hostname.toLowerCase());
}

export type DevToolsEndpoint = { port: number; path: string };

export function parseDevToolsActivePort(contents: string): DevToolsEndpoint {
  if (typeof contents !== 'string' || contents.length > 256) throw new Error('Invalid CDP browser endpoint file');
  const lines = contents.split(/\r\n|\n/u);
  if (lines.at(-1) === '') lines.pop();
  if (lines.length !== 2 || !/^(?:[1-9]\d{0,4})$/u.test(lines[0] ?? '') ||
      !/^\/devtools\/browser\/[A-Za-z0-9_-]{1,128}$/u.test(lines[1] ?? '')) {
    throw new Error('Invalid CDP browser endpoint file');
  }
  const port = Number(lines[0]);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) throw new Error('Invalid CDP browser endpoint file');
  return { port, path: lines[1]! };
}

export function parseCdpBrowserMetadata(input: unknown, endpoint: { port: number; path: string }): CdpBrowserMetadata {
  if (!isRecord(input) || !Number.isInteger(endpoint.port) || endpoint.port < 1 || endpoint.port > 65535 ||
      !/^\/devtools\/browser\/[A-Za-z0-9_-]{1,128}$/.test(endpoint.path)) {
    throw new Error('Invalid CDP browser metadata');
  }
  const browser = typeof input.Browser === 'string' ? input.Browser : '';
  const browserMatch = /^(HeadlessChrome|Chrome|Chromium|Edg|Edge)\/(\d+(?:\.\d+){1,3})$/.exec(browser);
  const browserName = browserMatch?.[1];
  const browserVersion = browserMatch?.[2];
  const protocolVersion = typeof input['Protocol-Version'] === 'string' ? input['Protocol-Version'] : '';
  const debuggerUrl = typeof input.webSocketDebuggerUrl === 'string' ? input.webSocketDebuggerUrl : '';
  if (!browserName || !browserVersion || browser.length > 128 ||
      protocolVersion !== SUPPORTED_CDP_PROTOCOL_VERSION || debuggerUrl.length > 512) {
    throw new Error('Unsupported CDP browser metadata');
  }
  let socketUrl: URL;
  try { socketUrl = new URL(debuggerUrl); }
  catch { throw new Error('Invalid CDP browser WebSocket endpoint'); }
  if (socketUrl.protocol !== 'ws:' || !isLoopbackHostname(socketUrl.hostname) ||
      socketUrl.port !== String(endpoint.port) || socketUrl.pathname !== endpoint.path ||
      socketUrl.username || socketUrl.password || socketUrl.search || socketUrl.hash) {
    throw new Error('CDP WebSocket endpoint does not match the isolated browser profile');
  }
  const product = browserName;
  return {
    browserProduct: product === 'Edg' || product === 'Edge' ? 'Edge' :
      product === 'HeadlessChrome' || product === 'Chrome' ? 'Chrome' : 'Chromium',
    browserVersion,
    protocolVersion,
    // Connect to the address used for launch rather than resolving an advertised
    // localhost hostname through machine-specific name-service configuration.
    webSocketDebuggerUrl: `ws://127.0.0.1:${endpoint.port}${endpoint.path}`
  };
}

export function parseCdpProtocolDescriptor(input: unknown): CdpProtocolCapabilities {
  if (!isRecord(input) || !isRecord(input.version) || !Array.isArray(input.domains) ||
      input.domains.length === 0 || input.domains.length > 512) {
    throw new Error('Malformed CDP protocol descriptor');
  }
  const major = parseProtocolNumber(input.version.major);
  const minor = parseProtocolNumber(input.version.minor);
  if (major !== 1 || minor !== 3) throw new Error('Unsupported CDP protocol descriptor version');

  const domains = new Set<string>();
  const commands = new Set<string>();
  const events = new Set<string>();
  let entries = 0;
  for (const rawDomain of input.domains) {
    if (!isRecord(rawDomain) || typeof rawDomain.domain !== 'string' ||
        !/^[A-Za-z][A-Za-z0-9]*$/.test(rawDomain.domain)) {
      throw new Error('Malformed CDP protocol domain');
    }
    const domain = rawDomain.domain;
    if (domains.has(domain)) throw new Error('Duplicate CDP protocol domain');
    domains.add(domain);
    for (const [kind, key, destination] of [
      ['command', 'commands', commands], ['event', 'events', events]
    ] as const) {
      const rawItems = rawDomain[key];
      if (rawItems === undefined) continue;
      if (!Array.isArray(rawItems)) throw new Error('Malformed CDP protocol descriptor');
      for (const rawItem of rawItems) {
        if (!isRecord(rawItem) || typeof rawItem.name !== 'string' || !/^[A-Za-z][A-Za-z0-9]*$/.test(rawItem.name)) {
          throw new Error(`Malformed CDP protocol ${kind}`);
        }
        const qualified = `${domain}.${rawItem.name}`;
        if (destination.has(qualified)) throw new Error(`Duplicate CDP protocol ${kind}`);
        destination.add(qualified);
        entries++;
        if (entries > 50_000) throw new Error('CDP protocol descriptor exceeds its entry limit');
      }
    }
  }
  const version = `${major}.${minor}`;
  if (version !== SUPPORTED_CDP_PROTOCOL_VERSION) throw new Error('Unsupported CDP protocol descriptor version');
  return { domains, commands, events, version };
}

function assertRequiredCdpCapabilities(capabilities: CdpProtocolCapabilities): void {
  const missingDomains = REQUIRED_CDP_DOMAINS.filter(domain => !capabilities.domains.has(domain));
  const missingCommands = REQUIRED_CDP_COMMANDS.filter(command => !capabilities.commands.has(command));
  const missingEvents = REQUIRED_CDP_EVENTS.filter(event => !capabilities.events.has(event));
  if (missingDomains.length || missingCommands.length || missingEvents.length) {
    const missing = [...missingDomains, ...missingCommands, ...missingEvents];
    throw new Error(`CDP browser is missing required capabilities: ${missing.join(', ')}`);
  }
}

export function negotiateCdpProtocol(versionMetadata: unknown, protocolDescriptor: unknown,
  endpoint: { port: number; path: string }): { browser: CdpBrowserMetadata; capabilities: CdpProtocolCapabilities } {
  const browser = parseCdpBrowserMetadata(versionMetadata, endpoint);
  const capabilities = parseCdpProtocolDescriptor(protocolDescriptor);
  if (capabilities.version !== browser.protocolVersion) throw new Error('CDP protocol metadata versions do not match');
  assertRequiredCdpCapabilities(capabilities);
  return { browser, capabilities };
}

async function readBoundedCdpJson(response: Response, maximumBytes: number, endpoint: 'version' | 'protocol', expectedUrl: string): Promise<unknown> {
  if (response.redirected || response.url !== expectedUrl || (response.status >= 300 && response.status < 400)) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`CDP /json/${endpoint} redirect or endpoint change is not allowed`);
  }
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`CDP /json/${endpoint} returned ${response.status}`);
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (!/^application\/json(?:\s*;|$)/iu.test(contentType)) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`CDP /json/${endpoint} returned an invalid content type`);
  }
  const contentLength = response.headers.get('content-length');
  if (contentLength !== null && (!/^\d+$/.test(contentLength) || Number(contentLength) > maximumBytes)) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`CDP /json/${endpoint} exceeded its size limit`);
  }
  if (!response.body) throw new Error(`CDP /json/${endpoint} response body unavailable`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      totalBytes += result.value.byteLength;
      if (totalBytes > maximumBytes) throw new Error(`CDP /json/${endpoint} exceeded its size limit`);
      chunks.push(result.value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error instanceof Error && error.message.includes('size limit')) throw error;
    throw new Error(`CDP /json/${endpoint} could not be read`);
  }
  try {
    const bytes = Buffer.concat(chunks.map(chunk => Buffer.from(chunk)), totalBytes);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return JSON.parse(text) as unknown;
  } catch { throw new Error(`CDP /json/${endpoint} returned invalid JSON`); }
}

export async function fetchCdpMetadata(endpoint: 'version' | 'protocol', port: number, maximumBytes: number,
  // Chromium's protocol descriptor can take several seconds on a cold Windows runner.
  // Keep the loopback request bounded while allowing the browser to finish starting.
  signal: AbortSignal = AbortSignal.timeout(15_000), fetchImpl: typeof fetch = fetch): Promise<unknown> {
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535 || !Number.isSafeInteger(maximumBytes) || maximumBytes < 1) {
    throw new Error('Invalid CDP metadata request');
  }
  const url = `http://127.0.0.1:${port}/json/${endpoint}`;
  const response = await fetchImpl(url, { signal, redirect: 'manual' });
  return readBoundedCdpJson(response, maximumBytes, endpoint, url);
}

/** Direct CDP transport for an isolated browser endpoint created by launchIsolatedBrowser. */
export class CdpClient {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Set<(event: CdpEvent) => void>();
  private readonly closeListeners = new Set<(reason: CdpConnectionCloseReason) => void>();
  private closed = false;
  private closeReason?: CdpConnectionCloseReason;

  private constructor(private readonly socket: WebSocket, private readonly capabilities: CdpProtocolCapabilities) {
    socket.addEventListener('message', event => this.onMessage(String(event.data)));
    socket.addEventListener('close', () => this.failAll('remote-close', new Error('CDP connection closed')));
    socket.addEventListener('error', () => this.failAll('transport-error', new Error('CDP connection error')));
  }

  static async connect(webSocketUrl: string, profileDir: string, capabilities?: CdpProtocolCapabilities,
    timeoutMs = 10_000): Promise<CdpClient> {
    let url: URL;
    try {
      if (webSocketUrl.length > 512 || /[\u0000-\u0020\u007f]/u.test(webSocketUrl)) throw new Error('invalid');
      url = new URL(webSocketUrl);
    } catch { throw new Error('Invalid CDP browser WebSocket endpoint'); }
    const port = Number(url.port);
    const canonicalUrl = `ws://${url.host}${url.pathname}`;
    if (url.protocol !== 'ws:' || !['127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase()) ||
        !Number.isSafeInteger(port) || port < 1 || port > 65_535 ||
        !/^\/devtools\/browser\/[A-Za-z0-9_-]{1,128}$/u.test(url.pathname) ||
        url.username || url.password || url.search || url.hash || webSocketUrl !== canonicalUrl) {
      throw new Error('CDP browser endpoint must be an exact loopback browser WebSocket');
    }
    const actual = await realpath(profileDir);
    const tempRoot = await realpath(tmpdir());
    if (!actual.startsWith(tempRoot + sep) || !actual.slice(tempRoot.length + 1).startsWith('echa-cdp-')) {
      throw new Error('CDP attachment requires a dedicated ECHA browser profile');
    }
    const endpoint = parseDevToolsActivePort(await readFile(join(actual, 'DevToolsActivePort'), 'utf8'));
    if (port !== endpoint.port || url.pathname !== endpoint.path) {
      throw new Error('CDP endpoint does not match the dedicated browser profile');
    }
    if (!capabilities || capabilities.version !== SUPPORTED_CDP_PROTOCOL_VERSION) {
      throw new Error('CDP capability negotiation is required before connection');
    }
    assertRequiredCdpCapabilities(capabilities);
    const socket = new WebSocket(url);
    await new Promise<void>((resolveOpen, rejectOpen) => {
      const timer = setTimeout(() => rejectOpen(new Error('CDP connection timeout')), timeoutMs);
      socket.addEventListener('open', () => { clearTimeout(timer); resolveOpen(); }, { once: true });
      socket.addEventListener('error', () => { clearTimeout(timer); rejectOpen(new Error('CDP connection failed')); }, { once: true });
    }).catch(error => { socket.close(); throw error; });
    return new CdpClient(socket, capabilities);
  }

  onEvent(listener: (event: CdpEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Subscribe to the single terminal transport signal. Error strings and close codes are never exposed. */
  onClosed(listener: (reason: CdpConnectionCloseReason) => void): () => void {
    if (this.closeReason) {
      try { listener(this.closeReason); } catch { /* A lifecycle observer cannot interrupt transport cleanup. */ }
      return () => {};
    }
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  supportsCommand(method: string): boolean {
    return this.capabilities.commands.has(method);
  }

  supportsEvent(method: string): boolean {
    return this.capabilities.events.has(method);
  }

  async send(method: string, params: Record<string, unknown> = {}, sessionId?: string, options: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<Record<string, unknown>> {
    if (this.closed || this.socket.readyState !== WebSocket.OPEN) throw new Error('CDP connection is not open');
    if (!/^[A-Za-z]+\.[A-Za-z]+$/.test(method)) throw new Error('Invalid CDP method');
    if (!this.capabilities.commands.has(method)) throw new Error(`CDP command was not negotiated: ${method}`);
    if (options.signal?.aborted) throw new Error('CDP command aborted');
    const id = this.nextId++;
    return new Promise((resolveResult, rejectResult) => {
      const timer = setTimeout(() => { this.removePending(id); rejectResult(new Error(`CDP ${method} timed out`)); }, options.timeoutMs ?? 10_000);
      const abort = () => { this.removePending(id); rejectResult(new Error(`CDP ${method} aborted`)); };
      options.signal?.addEventListener('abort', abort, { once: true });
      this.pending.set(id, { resolve: resolveResult, reject: rejectResult, timer, signal: options.signal, abort });
      try { this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); }
      catch (error) {
        this.failAll('transport-error', new Error('CDP connection error'));
        this.removePending(id);
        rejectResult(error instanceof Error ? error : new Error('CDP send failed'));
      }
    });
  }

  close(): void {
    this.failAll('local-close', new Error('CDP connection closed by caller'));
    this.socket.close();
  }

  /** Forced browser termination invalidates in-flight work immediately, even if the launcher exited. */
  terminateConnection(): boolean {
    if (this.closed) return false;
    this.failAll('browser-terminated', new Error('CDP browser terminated'));
    this.socket.close();
    return true;
  }

  private removePending(id: number): Pending | undefined {
    const pending = this.pending.get(id);
    if (!pending) return undefined;
    this.pending.delete(id);
    clearTimeout(pending.timer);
    if (pending.abort) pending.signal?.removeEventListener('abort', pending.abort);
    return pending;
  }

  private failAll(reason: CdpConnectionCloseReason, error: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.closeReason = reason;
    for (const id of this.pending.keys()) this.removePending(id)?.reject(error);
    const listeners = [...this.closeListeners];
    this.closeListeners.clear();
    for (const listener of listeners) {
      try { listener(reason); } catch { /* A lifecycle observer cannot interrupt transport cleanup. */ }
    }
  }

  private onMessage(data: string): void {
    let message: Record<string, unknown>;
    try { message = JSON.parse(data) as Record<string, unknown>; }
    catch { return; }
    if (typeof message.id === 'number') {
      const pending = this.removePending(message.id);
      if (!pending) return;
      const error = message.error as { message?: string } | undefined;
      if (error) pending.reject(new Error(`CDP error: ${error.message ?? 'unknown'}`));
      else pending.resolve((message.result ?? {}) as Record<string, unknown>);
      return;
    }
    if (typeof message.method === 'string' && this.capabilities.events.has(message.method)) {
      const event: CdpEvent = { method: message.method, params: (message.params ?? {}) as Record<string, unknown>,
        ...(typeof message.sessionId === 'string' ? { sessionId: message.sessionId } : {}) };
      for (const listener of this.listeners) listener(event);
    }
  }
}

export type IsolatedBrowser = {
  client: CdpClient;
  process: ChildProcess;
  profileDir: string;
  browserProduct: CdpBrowserProduct;
  browserVersion: string;
  protocolVersion: string;
  terminate: () => Promise<void>;
  close: () => Promise<void>;
};

async function waitForChildExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  const exited = () => {
    if (child.exitCode !== null || child.signalCode !== null) return true;
    if (process.platform !== 'win32' || child.pid === undefined) return false;
    try { process.kill(child.pid, 0); return false; }
    catch (error) { return (error as NodeJS.ErrnoException).code === 'ESRCH'; }
  };
  if (exited()) return true;
  return new Promise<boolean>(resolveExit => {
    const finish = () => {
      clearTimeout(timer);
      clearInterval(poll);
      child.removeListener('exit', finish);
      resolveExit(true);
    };
    const poll = setInterval(() => { if (exited()) { clearInterval(poll); finish(); } }, 200);
    const timer = setTimeout(() => {
      clearInterval(poll);
      child.removeListener('exit', finish);
      resolveExit(exited());
    }, timeoutMs);
    child.once('exit', finish);
    if (exited()) finish();
  });
}

async function terminateIsolatedBrowserProcess(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32' && child.pid !== undefined) {
    const systemRoot = process.env.SystemRoot || 'C:\\Windows';
    const taskkillPath = join(systemRoot, 'System32', 'taskkill.exe');
    const taskkill = spawn(taskkillPath, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    let helperTimer: NodeJS.Timeout | undefined;
    await new Promise<void>(resolveHelper => {
      const settle = () => {
        if (helperTimer) clearTimeout(helperTimer);
        taskkill.removeListener('close', settle);
        taskkill.removeListener('error', settle);
        resolveHelper();
      };
      helperTimer = setTimeout(() => {
        try { taskkill.kill(); } catch { /* The helper may have exited already. */ }
        settle();
      // A fresh Chromium profile can own many renderer and utility processes. Let taskkill
      // finish terminating the exact browser process tree before falling back to the root
      // child, otherwise killing the helper early can leave the root alive without its tree.
      }, 12_000);
      taskkill.once('close', settle);
      taskkill.once('error', settle);
    });
  } else {
    if (child.pid !== undefined && process.platform !== 'win32') {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* Fall back to the directly launched process below. */ }
    }
  }
  if (await waitForChildExit(child, 3_000)) return;
  try { child.kill(); } catch { /* The process may have exited between the check and kill. */ }
  if (!await waitForChildExit(child, 5_000)) throw new Error('BROWSER_PROCESS_TERMINATION_FAILED');
}

// Edge can hand the browser to another process after the launcher exits. Restrict
// cleanup to the executable and unique profile created for this session.
export async function terminateWindowsProfileProcesses(profileDir: string, executablePath: string): Promise<void> {
  if (process.platform !== 'win32') return;
  const script = `
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    $profile = [regex]::Escape($env:ECHA_CLEANUP_PROFILE)
    # Windows launchers may quote the entire argument when the path contains
    # spaces, or quote only its value. Match complete arguments in either form.
    $pattern = '(?:^|\\s)(?:"--user-data-dir=' + $profile + '"|--user-data-dir=(?:"' + $profile + '"|' + $profile + '))(?=\\s|$)'
    $exe = [IO.Path]::GetFullPath($env:ECHA_CLEANUP_EXECUTABLE)
    $name = [IO.Path]::GetFileName($exe).Replace("'", "''")
    $matches = Get-CimInstance Win32_Process -Filter "Name='$name'" | Where-Object {
      $_.ExecutablePath -and [string]::Equals($_.ExecutablePath,$exe,[StringComparison]::OrdinalIgnoreCase) -and
      $_.CommandLine -and [regex]::IsMatch($_.CommandLine,$pattern,[Text.RegularExpressions.RegexOptions]::IgnoreCase)
    }
    # Chromium passes the profile argument to many child processes. Terminate
    # matching roots first and let taskkill cover their descendants. Rechecking
    # every renderer through CIM can take a minute on a busy Windows host.
    $matchedIds = @{}
    foreach ($item in $matches) { $matchedIds[[int]$item.ProcessId] = $true }
    $roots = $matches | Where-Object { -not $matchedIds.ContainsKey([int]$_.ParentProcessId) }
    foreach ($item in $roots) {
      # Verify the PID still identifies the same process before terminating it.
      $remaining = Get-CimInstance Win32_Process -Filter "ProcessId=$($item.ProcessId)" -ErrorAction SilentlyContinue
      if (-not $remaining -or $remaining.CreationDate -ne $item.CreationDate) { continue }
      $start = New-Object System.Diagnostics.ProcessStartInfo
      $start.FileName = Join-Path $env:SystemRoot 'System32\\taskkill.exe'
      $start.Arguments = "/PID $($item.ProcessId) /T /F"
      $start.UseShellExecute = $false
      $start.CreateNoWindow = $true
      $start.RedirectStandardOutput = $true
      $start.RedirectStandardError = $true
      $kill = [System.Diagnostics.Process]::Start($start)
      try {
        if (-not $kill.WaitForExit(5000)) { try { $kill.Kill() } catch {} }
      } finally { $kill.Dispose() }
      $remaining = Get-CimInstance Win32_Process -Filter "ProcessId=$($item.ProcessId)" -ErrorAction SilentlyContinue
      if ($remaining -and $remaining.CreationDate -eq $item.CreationDate) {
        Stop-Process -Id $item.ProcessId -Force -ErrorAction SilentlyContinue
      }
    }
  `;
  const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // Windows PowerShell must discover its own modules. A PowerShell 7 module
  // path inherited from the caller can prevent Get-CimInstance from loading.
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'psmodulepath'));
  // CIM enumeration can transiently fail during process-tree teardown. Retry the
  // same exact executable/profile predicate without widening the kill scope.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await promisify(execFile)(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
        windowsHide: true, timeout: 20_000, maxBuffer: 128_000,
        env: { ...environment, ECHA_CLEANUP_PROFILE: profileDir, ECHA_CLEANUP_EXECUTABLE: executablePath }
      });
      return;
    } catch {
      if (attempt < 2) await delay(250 * (attempt + 1));
    }
  }
  throw new Error('BROWSER_PROFILE_CLEANUP_FAILED');
}

export async function launchIsolatedBrowser(executablePath: string): Promise<IsolatedBrowser> {
  const profileDir = await mkdtemp(join(tmpdir(), 'echa-cdp-'));
  const child = spawn(executablePath, [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`, 'about:blank'
  ], { windowsHide: true, stdio: 'ignore', detached: process.platform !== 'win32' });
  let client: CdpClient | undefined;
  let terminationPromise: Promise<void> | undefined;
  const terminate = () => {
    if (!terminationPromise) {
      // Install the promise before notifying listeners, which may synchronously request cleanup.
      terminationPromise = Promise.resolve().then(async () => {
        const forcedConnectionClose = client?.terminateConnection() === true;
        await terminateIsolatedBrowserProcess(child);
        // Edge may have handed off to a different process. Only the exact dedicated
        // executable/profile pair is eligible for this fallback.
        if (process.platform === 'win32' && (forcedConnectionClose || child.exitCode !== null)) {
          await terminateWindowsProfileProcesses(profileDir, executablePath);
        }
      }).catch(error => {
        terminationPromise = undefined;
        throw error;
      });
    }
    return terminationPromise;
  };
  const cleanup = async () => {
    if (client) {
      try { await client.send('Browser.close', {}, undefined, { timeoutMs: 2000 }); } catch { /* browser may close the socket first */ }
      client.close();
    }
    await terminate();
    const actual = await realpath(profileDir).catch(() => null);
    const tempRoot = await realpath(tmpdir());
    if (actual && actual.startsWith(tempRoot + sep) && actual.slice(tempRoot.length + 1).startsWith('echa-cdp-')) {
      // Windows can keep Chromium files open briefly. Recursive fs.rm retries
      // separately for each entry, making its total duration unbounded in
      // practice for a large profile. Retry the whole tree a bounded number of times.
      try { await rm(actual, { recursive: true, force: true, maxRetries: 0 }); }
      catch (error) {
        if (process.platform !== 'win32' || !['EBUSY', 'EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
        try { await terminateWindowsProfileProcesses(profileDir, executablePath); }
        catch {
          // A locked profile can outlive the owned process or a transient CIM
          // failure. Continue bounded file retries without masking the task result.
          console.warn('ECHA_BROWSER_PROFILE_CLEANUP_RETRY: scoped browser cleanup could not be confirmed.');
        }
        for (let attempt = 0; ; attempt++) {
          try { await rm(actual, { recursive: true, force: true, maxRetries: 0 }); break; }
          catch (retryError) {
            const locked = ['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes((retryError as NodeJS.ErrnoException).code ?? '');
            if (!locked) throw retryError;
            if (attempt >= 5) {
              // Windows may retain a Chromium journal lock after the owned process
              // tree exits. Preserve the task outcome and leave this isolated
              // profile in the temporary directory for later cleanup.
              console.warn('ECHA_BROWSER_PROFILE_RETAINED: an isolated browser profile remains locked after cleanup.');
              break;
            }
            await delay(200 * (attempt + 1));
          }
        }
      }
    }
  };
  try {
    let port = 0;
    let pathname = '';
    for (let attempt = 0; attempt < 100; attempt++) {
      // Edge on Windows can hand off to a second process and exit successfully
      // before the dedicated profile publishes DevToolsActivePort.
      if (child.exitCode !== null && (process.platform !== 'win32' || child.exitCode !== 0)) {
        throw new Error(`Browser exited before CDP endpoint: ${child.exitCode}`);
      }
      try {
        const endpoint = parseDevToolsActivePort(await readFile(join(profileDir, 'DevToolsActivePort'), 'utf8'));
        port = endpoint.port; pathname = endpoint.path;
        break;
      } catch { /* profile not ready */ }
      await delay(100);
    }
    if (!port || !/^\/devtools\/browser\/[A-Za-z0-9_-]+$/.test(pathname)) throw new Error('Browser did not create a valid CDP endpoint');
    const versionMetadata = await fetchCdpMetadata('version', port, MAX_VERSION_METADATA_BYTES);
    const protocolDescriptor = await fetchCdpMetadata('protocol', port, MAX_PROTOCOL_DESCRIPTOR_BYTES);
    const negotiated = negotiateCdpProtocol(versionMetadata, protocolDescriptor, { port, path: pathname });
    client = await CdpClient.connect(negotiated.browser.webSocketDebuggerUrl, profileDir, negotiated.capabilities);
    return {
      client, process: child, profileDir, browserProduct: negotiated.browser.browserProduct,
      browserVersion: negotiated.browser.browserVersion, protocolVersion: negotiated.browser.protocolVersion,
      terminate, close: cleanup
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

export function parseLocalBrowserUrl(input: unknown): URL {
  if (typeof input !== 'string' || input.length > 2048 || /[\u0000-\u001f\u007f]/u.test(input)) {
    throw new Error('BROWSER_URL_NOT_ALLOWED');
  }
  let url: URL;
  try { url = new URL(input); } catch { throw new Error('BROWSER_URL_NOT_ALLOWED'); }
  if (!['http:', 'https:'].includes(url.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      url.username || url.password) throw new Error('BROWSER_URL_NOT_ALLOWED');
  return url;
}

export type ApprovedBrowserRequest = {
  url: string;
  frameId: string;
  resourceType: 'Document';
} & (
  | { method: 'POST'; postData: string; contentType: 'application/x-www-form-urlencoded' }
  | { method: 'POST'; postData?: undefined; contentType: 'multipart/form-data'; expectedMultipart: BrowserMultipartExpectation }
  | { method: 'GET'; postData?: undefined; contentType?: undefined }
);

function parseJavaScriptDialogType(value: unknown): CdpJavaScriptDialogType {
  return value === 'alert' || value === 'confirm' || value === 'prompt' || value === 'beforeunload' ? value : 'unknown';
}

function isAllowedLocalRequest(input: unknown, approvedOrigin: string): boolean {
  if (typeof input !== 'string') return false;
  try {
    const url = new URL(input);
    return url.origin === approvedOrigin && ['http:', 'https:'].includes(url.protocol) &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  } catch { return false; }
}

export async function createPage(client: CdpClient, input: string, signal?: AbortSignal,
  authorizeOneRequest?: (request: { url?: unknown; method?: unknown; postData?: unknown; networkId?: unknown;
    postDataEntries?: unknown; resourceType?: unknown; frameId?: unknown; contentType?: unknown; readOnly?: boolean }) => boolean | 'capture-response',
  restrictUnapprovedRequests?: (request: { url?: unknown; method?: unknown; resourceType?: unknown; frameId?: unknown }) => boolean,
  handlePausedResponse?: (event: CdpEvent) => boolean,
  onJavaScriptDialog?: (type: CdpJavaScriptDialogType, outcome: 'dismissed' | 'failed') => void,
  onPageUnavailable?: (reason: CdpPageUnavailableReason) => void): Promise<{
  targetId: string; sessionId: string; close: () => void
}> {
  const url = parseLocalBrowserUrl(input);
  const target = await client.send('Target.createTarget', { url: 'about:blank' }, undefined, { signal });
  if (typeof target.targetId !== 'string') throw new Error('CDP did not return target ID');
  let sessionId: string | undefined;
  let unsubscribe = () => {};
  try {
    const attached = await client.send('Target.attachToTarget', { targetId: target.targetId, flatten: true }, undefined, { signal });
    if (typeof attached.sessionId !== 'string') throw new Error('CDP did not return session ID');
    sessionId = attached.sessionId;
    const approvedOrigin = url.origin;
    let pageUnavailableNotified = false;
    const notifyPageUnavailable = (reason: CdpPageUnavailableReason) => {
      if (pageUnavailableNotified) return;
      pageUnavailableNotified = true;
      try { onPageUnavailable?.(reason); } catch { /* Lifecycle observers cannot interrupt CDP event cleanup. */ }
    };
    unsubscribe = client.onEvent(event => {
      if (event.method === 'Page.crashed' && event.sessionId === sessionId) {
        notifyPageUnavailable('page-crashed');
        return;
      }
      if (event.method === 'Inspector.detached' && event.sessionId === sessionId) {
        notifyPageUnavailable('inspector-detached');
        return;
      }
      if (event.method === 'Target.detachedFromTarget' && event.params.sessionId === sessionId &&
          (event.params.targetId === undefined || event.params.targetId === target.targetId)) {
        notifyPageUnavailable('target-detached');
        return;
      }
      if (event.method === 'Target.targetCrashed' && event.params.targetId === target.targetId) {
        notifyPageUnavailable('target-crashed');
        return;
      }
      if (event.method === 'Page.javascriptDialogOpening' && event.sessionId === sessionId) {
        const type = parseJavaScriptDialogType(event.params.type);
        const report = (outcome: 'dismissed' | 'failed') => {
          try { onJavaScriptDialog?.(type, outcome); } catch { /* Dialog reporting must not interrupt dismissal. */ }
        };
        // Never accept page-originated confirmation, prompt, or beforeunload dialogs.
        // Alerts are also closed with accept=false; no page text or prompt value is inspected.
        void client.send('Page.handleJavaScriptDialog', { accept: false }, sessionId, { timeoutMs: 2_000 })
          .then(() => report('dismissed'))
          .catch(async () => {
            try {
              await client.send('Target.closeTarget', { targetId: target.targetId }, undefined, { timeoutMs: 2_000 });
            } catch {
              try { await client.send('Browser.close', {}, undefined, { timeoutMs: 2_000 }); }
              catch { client.close(); }
            }
            report('failed');
          });
        return;
      }
      if (event.method !== 'Fetch.requestPaused' || event.sessionId !== sessionId) return;
      const requestId = event.params.requestId;
      const responseStage = typeof event.params.responseStatusCode === 'number' ||
        Object.hasOwn(event.params, 'responseErrorReason');
      if (responseStage) {
        try {
          if (handlePausedResponse?.(event) === true) return;
        } catch { /* Unclaimed or malformed intercepted responses fail closed. */ }
        if (typeof requestId === 'string') {
          void client.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, sessionId).catch(() => {});
        }
        return;
      }
      const request = event.params.request as { url?: unknown; method?: unknown; postData?: unknown; postDataEntries?: unknown;
        headers?: unknown } | undefined;
      if (typeof requestId !== 'string') return;
      const readOnly = ['GET', 'HEAD'].includes(typeof request?.method === 'string' ? request.method.toUpperCase() : '') &&
        isAllowedLocalRequest(request?.url, approvedOrigin);
      const readOnlyRequest = { url: request?.url, method: request?.method, resourceType: event.params.resourceType,
        frameId: event.params.frameId };
      const restrictedReadOnly = readOnly && restrictUnapprovedRequests?.(readOnlyRequest) === true;
      let explicitlyApproved = false;
      let captureResponse = false;
      if ((!readOnly || restrictedReadOnly) && request !== undefined && isAllowedLocalRequest(request.url, approvedOrigin)) {
        try {
          const headers = request.headers && typeof request.headers === 'object' && !Array.isArray(request.headers)
            ? request.headers as Record<string, unknown> : {};
          const contentType = Object.entries(headers).find(([name]) => name.toLowerCase() === 'content-type')?.[1];
          const authorization = authorizeOneRequest?.({ url: request.url, method: request.method, postData: request.postData,
            postDataEntries: request.postDataEntries,
            networkId: event.params.networkId, resourceType: event.params.resourceType, frameId: event.params.frameId,
            contentType: typeof contentType === 'string' ? contentType.trim() : undefined,
            readOnly });
          explicitlyApproved = authorization === true || authorization === 'capture-response';
          captureResponse = authorization === 'capture-response';
        } catch { explicitlyApproved = false; }
      }
      const allowed = explicitlyApproved || (readOnly && !restrictedReadOnly);
      const method = allowed ? 'Fetch.continueRequest' : 'Fetch.failRequest';
      const params = allowed ? { requestId, ...(captureResponse ? { interceptResponse: true } : {}) }
        : { requestId, errorReason: 'BlockedByClient' };
      void client.send(method, params, sessionId).catch(() => {});
    });
    await client.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId, { signal });
    await client.send('Page.enable', {}, sessionId, { signal });
    await client.send('Runtime.enable', {}, sessionId, { signal });
    await client.send('Network.enable', {}, sessionId, { signal });
    await client.send('Network.setBypassServiceWorker', { bypass: true }, sessionId, { signal });
    const navigation = await client.send('Page.navigate', { url: url.href }, sessionId, { signal });
    const expectedLoaderId = typeof navigation.loaderId === 'string' ? navigation.loaderId : undefined;
    let committed = false;
    for (let attempt = 0; attempt < 150; attempt++) {
      signal?.throwIfAborted();
      const tree = await client.send('Page.getFrameTree', {}, sessionId, { signal });
      const root = (tree.frameTree as { frame?: { url?: unknown; loaderId?: unknown } } | undefined)?.frame;
      if (root && typeof root.url === 'string' && root.url !== 'about:blank') {
        if (!isAllowedLocalRequest(root.url, url.origin)) throw new Error('BROWSER_ORIGIN_BLOCKED');
        const frameMatchesNavigation = !expectedLoaderId || root.loaderId === expectedLoaderId;
        const readyState = await evaluate<string>(client, sessionId, 'document.readyState', signal);
        if (frameMatchesNavigation && ['interactive', 'complete'].includes(readyState)) { committed = true; break; }
      }
      await delay(100, undefined, { signal });
    }
    if (!committed) throw new Error('CDP navigation timed out');
    return { targetId: target.targetId, sessionId, close: unsubscribe };
  } catch (error) {
    unsubscribe();
    await client.send('Target.closeTarget', { targetId: target.targetId }).catch(() => {});
    throw error;
  }
}

export async function evaluate<T>(client: CdpClient, sessionId: string, expression: string, signal?: AbortSignal): Promise<T> {
  const response = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId, { signal });
  if (response.exceptionDetails) throw new Error('CDP JavaScript evaluation failed');
  const result = response.result as { value?: T } | undefined;
  return result?.value as T;
}
