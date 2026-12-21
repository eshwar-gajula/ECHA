import { McpHttpClient, type HttpMcpPolicy } from './mcp-http.js';
import { McpStdioClient, type McpServerPolicy } from './mcp.js';
import { createHash } from 'node:crypto';
import { validResourceUri, type McpPrompt, type McpResource } from './mcp-resources.js';
import type { McpProgressListener } from './mcp-progress.js';
import type { McpResourceUpdateListener } from './mcp-resource-subscriptions.js';

export type McpConfiguration =
  | { transport: 'stdio'; policy: McpServerPolicy; allowedTools: string[]; agentReadTools: string[] }
  | { transport: 'http'; policy: HttpMcpPolicy; allowedTools: string[]; agentReadTools: string[] };

export type McpClient = {
  listTools(): Array<{ name: string; description?: string; inputSchema: Record<string, unknown> }>;
  callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal, onProgress?: McpProgressListener): Promise<unknown>;
  listResources(): McpResource[];
  listPrompts(): McpPrompt[];
  readResource(uri: string, signal?: AbortSignal): Promise<Record<string, unknown>>;
  subscribeResource(uri: string, listener: McpResourceUpdateListener, signal?: AbortSignal, disconnected?: () => void): Promise<() => Promise<void>>;
  getPrompt(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>>;
  close(skipRemote?: boolean): Promise<void>;
};

export function mcpConfigurationFromEnvironment(env: NodeJS.ProcessEnv = process.env): McpConfiguration | undefined {
  const parseNames = (value: string | undefined, limit: number): string[] | undefined => {
    const names = (value ?? '').split(',').map(name => name.trim()).filter(Boolean);
    if (names.length > limit || new Set(names).size !== names.length || names.some(name => name.length > 200 || /[\u0000-\u001f\u007f]/.test(name))) return undefined;
    return names;
  };
  const allowedTools = parseNames(env.ECHA_MCP_ALLOWED_TOOLS, 64);
  const agentReadTools = parseNames(env.ECHA_MCP_AGENT_READ_TOOLS, 16);
  const allowedResources = parseNames(env.ECHA_MCP_ALLOWED_RESOURCES, 64);
  const allowedPrompts = parseNames(env.ECHA_MCP_ALLOWED_PROMPTS, 64);
  if (!allowedTools || !agentReadTools || !allowedResources || !allowedPrompts ||
      (!allowedTools.length && !allowedResources.length && !allowedPrompts.length) || allowedResources.some(uri => !validResourceUri(uri)) ||
      agentReadTools.some(name => !allowedTools.includes(name))) return undefined;
  const transport = env.ECHA_MCP_TRANSPORT ?? 'stdio';
  if (transport === 'http') {
    const url = env.ECHA_MCP_URL;
    if (!url) return undefined;
    return { transport, policy: { url, allowedTools, allowedResources, allowedPrompts, bearerToken: env.ECHA_MCP_BEARER_TOKEN, timeoutMs: 15_000, maxResponseBytes: 262_144 }, allowedTools, agentReadTools };
  }
  if (transport !== 'stdio') return undefined;
  const executable = env.ECHA_MCP_EXECUTABLE; const root = env.ECHA_MCP_ROOT;
  if (!executable || !root) return undefined;
  let args: unknown;
  try { args = JSON.parse(env.ECHA_MCP_ARGS_JSON ?? '[]'); } catch { return undefined; }
  if (!Array.isArray(args) || args.length > 32 || args.some(arg => typeof arg !== 'string' || arg.length > 4096 || arg.includes('\0'))) return undefined;
  return { transport, policy: { executable, root, args, allowedTools, allowedResources, allowedPrompts, timeoutMs: 15_000, maxMessageBytes: 262_144 }, allowedTools, agentReadTools };
}

export async function connectMcp(configuration: McpConfiguration, signal?: AbortSignal): Promise<McpClient> {
  return configuration.transport === 'stdio'
    ? McpStdioClient.connect(configuration.policy, signal)
    : McpHttpClient.connect(configuration.policy, signal);
}

export function mcpToolFunctionName(name: string): string {
  return `mcp_tool_${createHash('sha256').update(name).digest('hex').slice(0, 32)}`;
}
