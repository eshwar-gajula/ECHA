import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { validateJsonSchema } from './json-schema.js';
import { discoverMcpTools } from './mcp-tools.js';
import { discoverMcpContent, validateMcpContentResult, validateMcpPromptArguments, type McpContentPolicy, type McpPrompt, type McpResource } from './mcp-resources.js';
import { McpProgressTracker, type McpProgressListener } from './mcp-progress.js';
import { McpResourceSubscriptions, type McpResourceUpdateListener } from './mcp-resource-subscriptions.js';
import { McpServerRequestGuard } from './mcp-server-request.js';
import { privateMcpArguments } from './mcp-argument-privacy.js';
import { terminateOwnedChild } from './owned-child-cleanup.js';

export type McpTool = { name: string; description?: string; inputSchema: Record<string, unknown> };
export type McpContent = { type: string; text?: string; [key: string]: unknown };
export type McpToolResult = { content: McpContent[]; isError?: boolean; structuredContent?: unknown };
export type McpServerPolicy = McpContentPolicy & { executable: string; args: string[]; root: string; timeoutMs?: number; maxMessageBytes?: number; allowedTools: readonly string[] };
type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

export class McpStdioClient {
  private child?: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private buffer = '';
  private pending = new Map<number, Pending>();
  private progress = new Map<string, McpProgressTracker>();
  private tools = new Map<string, McpTool>();
  private resources: McpResource[] = [];
  private prompts: McpPrompt[] = [];
  private subscriptions = new McpResourceSubscriptions(this.request.bind(this));
  private closed = false;
  private childClosed = false;
  private closing?: Promise<void>;
  private serverRequests = new McpServerRequestGuard();
  private constructor(private readonly policy: McpServerPolicy) {}

  static async connect(policy: McpServerPolicy, signal?: AbortSignal): Promise<McpStdioClient> {
    if (!isAbsolute(policy.executable) || !Array.isArray(policy.args) || policy.args.some(arg => typeof arg !== 'string' || arg.includes('\0')) ||
        !Array.isArray(policy.allowedTools) || policy.allowedTools.some(name => typeof name !== 'string' || !name)) throw new Error('MCP_POLICY_INVALID');
    const root = await realpath(policy.root);
    const executable = await realpath(policy.executable);
    const within = relative(root, executable);
    if (within === '..' || within.startsWith(`..${sep}`) || isAbsolute(within)) throw new Error('MCP_EXECUTABLE_OUTSIDE_ROOT');
    const client = new McpStdioClient(policy);
    client.child = spawn(executable, policy.args, { cwd: root, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '' } });
    client.child.stdout.setEncoding('utf8');
    client.child.stdout.on('data', (chunk: string) => client.receive(chunk));
    client.child.stderr.resume();
    client.child.stdin.on('error', () => client.failAll(new Error('MCP_SERVER_CLOSED')));
    client.child.once('error', error => client.failAll(error));
    client.child.once('close', () => { client.childClosed = true; client.closed = true; client.failAll(new Error('MCP_SERVER_CLOSED')); });
    try {
      const init = await client.request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'echa', version: '0.1.0' } }, signal) as { protocolVersion?: unknown; capabilities?: unknown };
      if (!init || typeof init.protocolVersion !== 'string' || !['2025-11-25', '2025-06-18', '2025-03-26'].includes(init.protocolVersion)) throw new Error('MCP_PROTOCOL_UNSUPPORTED');
      client.subscriptions.configure(init.capabilities);
      client.write({ jsonrpc: '2.0', method: 'notifications/initialized' });
      for (const tool of await discoverMcpTools(policy.allowedTools, client.request.bind(client), signal)) client.tools.set(tool.name, tool);
      const content = await discoverMcpContent(policy, init.capabilities, client.request.bind(client), signal);
      client.resources = content.resources; client.prompts = content.prompts;
      return client;
    } catch (error) { await client.close(); throw error; }
  }

  listTools(): McpTool[] { return [...this.tools.values()]; }
  listResources() { return [...this.resources]; }
  listPrompts() { return [...this.prompts]; }
  subscribeResource(uri: string, listener: McpResourceUpdateListener, signal?: AbortSignal, disconnected?: () => void) {
    return this.subscriptions.subscribe(uri, this.resources, listener, signal, disconnected);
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

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal, onProgress?: McpProgressListener): Promise<McpToolResult> {
    const tool = this.tools.get(name);
    if (!tool) throw new Error('MCP_TOOL_DENIED');
    const safeArgs = privateMcpArguments(args);
    if (!validateJsonSchema(safeArgs, tool.inputSchema)) throw new Error('MCP_ARGUMENTS_INVALID');
    const progressId = onProgress ? `progress-${this.nextId}` : undefined;
    if (progressId && onProgress) this.progress.set(progressId, new McpProgressTracker(progressId, onProgress));
    let result: McpToolResult;
    try { result = await this.request('tools/call', { name, arguments: safeArgs, ...(progressId ? { _meta: { progressToken: progressId } } : {}) }, signal) as McpToolResult; }
    finally { if (progressId) this.progress.delete(progressId); }
    if (!result || !Array.isArray(result.content)) throw new Error('MCP_RESULT_INVALID');
    return result;
  }

  private request(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    if (this.closed || !this.child || signal?.aborted) return Promise.reject(new Error('MCP_CLOSED_OR_CANCELLED'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timeout = Math.min(Math.max(this.policy.timeoutMs ?? 30_000, 1), 120_000);
      const cancel = () => {
        if (method === 'initialize') { void this.close(); return; }
        try { this.write({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id } }); } catch { /* Best effort. */ }
      };
      const timer = setTimeout(() => {
        this.pending.delete(id); signal?.removeEventListener('abort', onAbort);
        reject(new Error('MCP_TIMEOUT')); cancel();
      }, timeout);
      const onAbort = () => {
        clearTimeout(timer); this.pending.delete(id); reject(new Error('MCP_CANCELLED')); cancel();
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, { resolve: value => { signal?.removeEventListener('abort', onAbort); resolve(value); }, reject: error => { signal?.removeEventListener('abort', onAbort); reject(error); }, timer });
      try { this.write({ jsonrpc: '2.0', id, method, params }); }
      catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }

  private write(value: unknown): void {
    const line = JSON.stringify(value) + '\n';
    if (Buffer.byteLength(line) > Math.min(this.policy.maxMessageBytes ?? 1_048_576, 1_048_576)) throw new Error('MCP_MESSAGE_TOO_LARGE');
    if (!this.child?.stdin.write(line)) this.child?.stdin.once('drain', () => {});
  }

  private receive(chunk: string): void {
    this.buffer += chunk;
    const limit = Math.min(this.policy.maxMessageBytes ?? 1_048_576, 1_048_576);
    if (Buffer.byteLength(this.buffer) > limit) { this.failAll(new Error('MCP_MESSAGE_TOO_LARGE')); void this.close(); return; }
    let index: number;
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index); this.buffer = this.buffer.slice(index + 1);
      if (!line.trim()) continue;
      let message: { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown; result?: unknown; error?: { message?: unknown } };
      try {
        const parsed: unknown = JSON.parse(line);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('MCP_INVALID_JSON');
        message = parsed as typeof message;
      } catch { this.failAll(new Error('MCP_INVALID_JSON')); void this.close(); return; }
      if (message.jsonrpc === '2.0' && typeof message.method === 'string' && message.id !== undefined) {
        try { const reply = this.serverRequests.reply(message); if (reply) this.write(reply); }
        catch { this.failAll(new Error('MCP_SERVER_REQUEST_LIMIT')); void this.close(); return; }
        continue;
      }
      if (message.jsonrpc === '2.0' && message.method === 'notifications/progress' && message.id === undefined) {
        const progressId = message.params && typeof message.params === 'object' && 'progressToken' in message.params ? message.params.progressToken : undefined;
        if (typeof progressId === 'string') this.progress.get(progressId)?.receive(message.params);
        continue;
      }
      if (message.jsonrpc === '2.0' && message.method === 'notifications/resources/updated' && message.id === undefined) {
        this.subscriptions.receive(message.params); continue;
      }
      if (message.jsonrpc !== '2.0' || typeof message.id !== 'number') continue;
      const pending = this.pending.get(message.id);
      if (!pending) continue;
      this.pending.delete(message.id); clearTimeout(pending.timer);
      if (message.error) pending.reject(new Error('MCP_REMOTE_ERROR'));
      else pending.resolve(message.result);
    }
  }

  private failAll(error: Error): void {
    this.subscriptions.clear(true);
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.pending.clear();
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true;
    this.subscriptions.clear();
    this.failAll(new Error('MCP_CLOSED'));
    const child = this.child;
    if (!child || this.childClosed) return this.closing = Promise.resolve();
    child.stdin.end();
    // All concurrent close callers await the same bounded termination. This
    // keeps the caller's admission lease held through process shutdown.
    return this.closing = terminateOwnedChild(child, 1000).then(() => {});
  }
}
