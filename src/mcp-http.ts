import { validateJsonSchema } from './json-schema.js';
import { randomUUID } from 'node:crypto';
import { McpServerRequestGuard } from './mcp-server-request.js';
import { McpProgressTracker, type McpProgressListener } from './mcp-progress.js';
import { McpResourceSubscriptions, type McpResourceUpdateListener } from './mcp-resource-subscriptions.js';
import { discoverMcpTools } from './mcp-tools.js';
import { discoverMcpContent, validateMcpContentResult, validateMcpPromptArguments, type McpContentPolicy, type McpPrompt, type McpResource } from './mcp-resources.js';
import { privateMcpArguments } from './mcp-argument-privacy.js';

export type HttpMcpPolicy = McpContentPolicy & { url: string; allowedTools: readonly string[]; bearerToken?: string; timeoutMs?: number; maxResponseBytes?: number };
export type HttpMcpTool = { name: string; description?: string; inputSchema: Record<string, unknown> };
export type HttpMcpResult = { content: Array<{ type: string; text?: string }>; isError?: boolean; structuredContent?: unknown };

export class McpHttpClient {
  private nextId = 1;
  private sessionId?: string;
  private version = '2025-11-25';
  private tools = new Map<string, HttpMcpTool>();
  private resources: McpResource[] = [];
  private prompts: McpPrompt[] = [];
  private closed = false;
  private serverRequests = new McpServerRequestGuard();
  private subscriptions = new McpResourceSubscriptions(this.request.bind(this));
  private notificationStream?: AbortController;
  private openingNotifications?: Promise<void>;
  private constructor(private readonly policy: HttpMcpPolicy, private readonly fetcher: typeof fetch) {}

  static async connect(policy: HttpMcpPolicy, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<McpHttpClient> {
    const url = new URL(policy.url);
    if (!['https:', 'http:'].includes(url.protocol) || (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) || url.username || url.password || url.hash) throw new Error('MCP_HTTP_URL_INVALID');
    if (!Array.isArray(policy.allowedTools) || policy.allowedTools.some(name => typeof name !== 'string' || !name || name.length > 200)) throw new Error('MCP_POLICY_INVALID');
    const client = new McpHttpClient(policy, fetcher);
    try {
      const initialized = await client.request('initialize', { protocolVersion: client.version, capabilities: {}, clientInfo: { name: 'echa', version: '0.1.0' } }, signal, true) as { protocolVersion?: unknown; capabilities?: unknown };
      if (!initialized || typeof initialized.protocolVersion !== 'string' || !['2025-11-25', '2025-06-18', '2025-03-26'].includes(initialized.protocolVersion)) throw new Error('MCP_PROTOCOL_UNSUPPORTED');
      client.version = initialized.protocolVersion;
      client.subscriptions.configure(initialized.capabilities);
      await client.notify('notifications/initialized', signal);
      for (const tool of await discoverMcpTools(policy.allowedTools, client.request.bind(client), signal)) client.tools.set(tool.name, tool);
      const content = await discoverMcpContent(policy, initialized.capabilities, client.request.bind(client), signal);
      client.resources = content.resources; client.prompts = content.prompts;
      return client;
    } catch (error) { await client.close(signal?.aborted); throw error; }
  }

  listTools(): HttpMcpTool[] { return [...this.tools.values()]; }
  listResources() { return [...this.resources]; }
  listPrompts() { return [...this.prompts]; }
  async subscribeResource(uri: string, listener: McpResourceUpdateListener, signal?: AbortSignal, disconnected?: () => void) {
    signal?.throwIfAborted();
    if (!this.subscriptions.available) throw new Error('MCP_SUBSCRIPTIONS_UNSUPPORTED');
    if (!this.resources.some(resource => resource.uri === uri)) throw new Error('MCP_RESOURCE_DENIED');
    await this.openNotificationStream(signal);
    if (this.closed || !this.notificationStream) throw new Error('MCP_NOTIFICATIONS_UNAVAILABLE');
    return this.subscriptions.subscribe(uri, this.resources, listener, signal, disconnected);
  }

  /** A session GET stream carries unsolicited notifications. A dropped stream invalidates subscriptions. */
  private openNotificationStream(signal?: AbortSignal): Promise<void> {
    if (this.closed) return Promise.reject(new Error('MCP_CLOSED'));
    if (this.openingNotifications) return this.openingNotifications;
    const controller = new AbortController();
    this.notificationStream = controller;
    const cancel = () => controller.abort();
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    const open = async () => {
      const timer = setTimeout(() => controller.abort(), Math.min(Math.max(this.policy.timeoutMs ?? 15_000, 1), 120_000));
      let response: Response;
      try {
        response = await this.fetcher(this.policy.url, { method: 'GET', headers: { ...this.headers(), accept: 'text/event-stream' },
          signal: controller.signal, redirect: 'error' });
        } finally { clearTimeout(timer); }
      if (!response.ok || !response.body || !response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
        await response.body?.cancel().catch(() => {}); throw new Error('MCP_NOTIFICATIONS_UNAVAILABLE');
      }
      const reader = response.body.getReader();
      const consume = async () => {
        const decoder = new TextDecoder(); let pending = '';
        const max = Math.min(Math.max(this.policy.maxResponseBytes ?? 262_144, 1), 1_048_576);
        try {
          for (;;) {
            const part = await reader.read();
            if (part.done) break;
            pending += decoder.decode(part.value, { stream: true });
            let boundary: RegExpExecArray | null;
            while ((boundary = /\r?\n\r?\n/u.exec(pending))) {
              const frame = pending.slice(0, boundary.index); pending = pending.slice(boundary.index + boundary[0].length);
              if (Buffer.byteLength(frame) > max) throw new Error('MCP_RESPONSE_TOO_LARGE');
              const data = frame.split(/\r?\n/u).filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /u, '')).join('\n');
              if (!data) continue;
              const item: unknown = JSON.parse(data);
              await this.replyToServer(item, controller.signal);
              if (item && typeof item === 'object' && !Array.isArray(item) && 'jsonrpc' in item && item.jsonrpc === '2.0' &&
                  'method' in item && item.method === 'notifications/resources/updated' && !('id' in item) && 'params' in item) this.subscriptions.receive(item.params);
            }
            if (Buffer.byteLength(pending) > max) throw new Error('MCP_RESPONSE_TOO_LARGE');
          }
        } catch { /* A broken notification stream invalidates its subscriptions. */ }
        finally {
          void reader.cancel().catch(() => {}); reader.releaseLock();
          signal?.removeEventListener('abort', cancel);
          if (this.notificationStream === controller) { this.subscriptions.clear(!this.closed); this.notificationStream = undefined; this.openingNotifications = undefined; }
        }
      };
      void consume();
    };
    this.openingNotifications = open().catch(error => {
      signal?.removeEventListener('abort', cancel);
      if (this.notificationStream === controller) { this.notificationStream = undefined; this.openingNotifications = undefined; }
      throw error;
    });
    return this.openingNotifications;
  }
  async readResource(uri: string, signal?: AbortSignal) {
    if (!this.resources.some(r => r.uri === uri)) throw new Error('MCP_RESOURCE_DENIED');
    return validateMcpContentResult(await this.request('resources/read', { uri }, signal), uri);
  }
  async getPrompt(name: string, args: Record<string, unknown>, signal?: AbortSignal) {
    const prompt = this.prompts.find(p => p.name === name);
    if (!prompt) throw new Error('MCP_PROMPT_DENIED');
    const safeArgs = privateMcpArguments(args);
    validateMcpPromptArguments(prompt, safeArgs);
    return validateMcpContentResult(await this.request('prompts/get', { name, arguments: safeArgs }, signal));
  }

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal, onProgress?: McpProgressListener): Promise<HttpMcpResult> {
    const tool = this.tools.get(name);
    if (!tool) throw new Error('MCP_TOOL_DENIED');
    const safeArgs = privateMcpArguments(args);
    if (!validateJsonSchema(safeArgs, tool.inputSchema)) throw new Error('MCP_ARGUMENTS_INVALID');
    const tracker = onProgress ? new McpProgressTracker(randomUUID(), onProgress) : undefined;
    const result = await this.request('tools/call', { name, arguments: safeArgs,
      ...(tracker ? { _meta: { progressToken: tracker.token } } : {}) }, signal, false, tracker) as HttpMcpResult;
    if (!result || !Array.isArray(result.content)) throw new Error('MCP_RESULT_INVALID');
    return result;
  }

  private headers(): Record<string, string> {
    return { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': this.version,
      ...(this.sessionId ? { 'mcp-session-id': this.sessionId } : {}), ...(this.policy.bearerToken ? { authorization: `Bearer ${this.policy.bearerToken}` } : {}) };
  }

  private async post(body: unknown, signal?: AbortSignal): Promise<Response> {
    if (this.closed) throw new Error('MCP_CLOSED');
    const timeout = Math.min(Math.max(this.policy.timeoutMs ?? 15_000, 1), 120_000);
    const response = await this.fetcher(this.policy.url, { method: 'POST', headers: this.headers(), body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout), redirect: 'error' });
    if (!response.ok) throw new Error(`MCP_HTTP_${response.status}`);
    const session = response.headers.get('mcp-session-id');
    if (session && !this.sessionId) this.sessionId = session;
    return response;
  }

  private async notify(method: string, signal?: AbortSignal): Promise<void> { await this.post({ jsonrpc: '2.0', method }, signal); }

  private async replyToServer(message: unknown, signal?: AbortSignal): Promise<boolean> {
    const reply = this.serverRequests.reply(message);
    if (!reply) return false;
    const timeout = AbortSignal.timeout(2000);
    const response = await this.post(reply, signal ? AbortSignal.any([signal, timeout]) : timeout);
    await response.body?.cancel().catch(() => {});
    return true;
  }

  private async request(method: string, params: Record<string, unknown>, signal?: AbortSignal, initializing = false, tracker?: McpProgressTracker): Promise<unknown> {
    const id = this.nextId++;
    const timeout = Math.min(Math.max(this.policy.timeoutMs ?? 15_000, 1), 120_000);
    const timeoutSignal = AbortSignal.timeout(timeout);
    const deadline = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    try { return await this.executeRequest(id, method, params, deadline, initializing, tracker); }
    catch (error) {
      // An aborted caller may have revoked project privacy. Never initiate a new remote request then.
      if (!initializing && timeoutSignal.aborted && !signal?.aborted && !this.closed) {
        await this.post({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id } }, AbortSignal.timeout(1000))
          .then(response => response.body?.cancel()).catch(() => {});
      }
      throw error;
    }
  }

  private async executeRequest(id: number, method: string, params: Record<string, unknown>, deadline: AbortSignal,
    initializing: boolean, tracker?: McpProgressTracker): Promise<unknown> {
    const response = await this.post({ jsonrpc: '2.0', id, method, params }, deadline);
    const limit = Math.min(Math.max(this.policy.maxResponseBytes ?? 262_144, 1), 1_048_576);
    const reader = response.body?.getReader();
    if (!reader) throw new Error('MCP_RESPONSE_INVALID');
    const chunks: Uint8Array[] = []; let size = 0;
    const stream = response.headers.get('content-type')?.toLowerCase().includes('text/event-stream');
    const decoder = new TextDecoder();
    let pending = '';
    let envelope: unknown;
    const parse = (text: string): unknown => {
      try { return JSON.parse(text); } catch { throw new Error('MCP_RESPONSE_INVALID'); }
    };
    const accept = (message: unknown): boolean => {
      if (!message || typeof message !== 'object' || Array.isArray(message)) throw new Error('MCP_RESPONSE_INVALID');
      const item = message as Record<string, unknown>;
      if (item.jsonrpc !== '2.0') throw new Error('MCP_RESPONSE_INVALID');
      if (typeof item.method === 'string' && 'id' in item) return false;
      if (typeof item.method === 'string' && !('id' in item)) {
        if (item.method === 'notifications/progress') tracker?.receive(item.params);
        if (item.method === 'notifications/resources/updated') this.subscriptions.receive(item.params);
        return false;
      }
      if (item.id !== id) return false;
      envelope = item;
      return true;
    };
    const abort = () => { void reader.cancel(deadline.reason).catch(() => {}); };
    deadline.addEventListener('abort', abort, { once: true });
    try {
      deadline.throwIfAborted();
      while (true) {
        const next = await reader.read();
        deadline.throwIfAborted();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > limit) throw new Error('MCP_RESPONSE_TOO_LARGE');
        if (!stream) { chunks.push(next.value); continue; }
        pending += decoder.decode(next.value, { stream: true });
        let boundary: RegExpExecArray | null;
        while ((boundary = /\r?\n\r?\n/u.exec(pending))) {
          const frame = pending.slice(0, boundary.index);
          pending = pending.slice(boundary.index + boundary[0].length);
          const data = frame.split(/\r?\n/u).filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /u, '')).join('\n');
          if (data) { const message = parse(data); if (!(await this.replyToServer(message, deadline)) && accept(message)) break; }
        }
        if (envelope !== undefined) break;
      }
      if (!stream) envelope = parse(decoder.decode(Buffer.concat(chunks, size)));
    } finally {
      deadline.removeEventListener('abort', abort);
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    if (!envelope || typeof envelope !== 'object' || !('id' in envelope) || envelope.id !== id) throw new Error('MCP_RESPONSE_INVALID');
    if ('error' in envelope) throw new Error('MCP_REMOTE_ERROR');
    if (!('result' in envelope)) throw new Error('MCP_RESPONSE_INVALID');
    if (!initializing && this.closed) throw new Error('MCP_CLOSED');
    return envelope.result;
  }

  async close(skipRemote = false): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.subscriptions.clear();
    this.notificationStream?.abort();
    if (!this.sessionId || skipRemote) return;
    const timeout = Math.min(Math.max(this.policy.timeoutMs ?? 15_000, 1), 2000);
    await this.fetcher(this.policy.url, { method: 'DELETE', headers: this.headers(), signal: AbortSignal.timeout(timeout), redirect: 'error' }).catch(() => {});
  }
}
