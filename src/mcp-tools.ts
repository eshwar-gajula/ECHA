import { isSupportedToolInputSchema } from './json-schema.js';
import type { McpTool } from './mcp.js';

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const label = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 &&
  value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value);
const description = (value: unknown): value is string => typeof value === 'string' && value.length <= 4000 &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(value);

/** Discover explicitly allowed tools across bounded MCP cursor pages. */
export async function discoverMcpTools(allowed: readonly string[],
  request: (method: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>, signal?: AbortSignal): Promise<McpTool[]> {
  if (!allowed.length) return [];
  const tools = new Map<string, McpTool>(), cursors = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 8; page++) {
    signal?.throwIfAborted();
    const response = await request('tools/list', cursor ? { cursor } : {}, signal);
    signal?.throwIfAborted();
    if (!object(response) || !Array.isArray(response.tools) || response.tools.length > 256) throw new Error('MCP_TOOLS_INVALID');
    for (const item of response.tools) {
      if (!object(item) || !label(item.name, 200) || !allowed.includes(item.name) || tools.has(item.name) ||
          (item.description !== undefined && !description(item.description)) || !isSupportedToolInputSchema(item.inputSchema)) continue;
      tools.set(item.name, { name: item.name, inputSchema: item.inputSchema as Record<string, unknown>,
        ...(typeof item.description === 'string' ? { description: item.description } : {}) });
    }
    if (response.nextCursor === undefined) return [...tools.values()];
    if (!label(response.nextCursor, 1000) || cursors.has(response.nextCursor) || page === 7) throw new Error('MCP_TOOLS_INVALID');
    cursor = response.nextCursor; cursors.add(cursor);
  }
  throw new Error('MCP_TOOLS_INVALID');
}
