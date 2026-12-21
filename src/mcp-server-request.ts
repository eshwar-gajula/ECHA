export type McpServerReply =
  | { jsonrpc: '2.0'; id: string | number; result: Record<string, never> }
  | { jsonrpc: '2.0'; id: string | number; error: { code: number; message: string } };

/** Reply only to valid server requests. No sampling, elicitation or filesystem access is advertised. */
export function mcpServerReply(message: unknown): McpServerReply | undefined {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return;
  const item = message as Record<string, unknown>;
  if (item.jsonrpc !== '2.0' || typeof item.method !== 'string' || !('id' in item)) return;
  const id = item.id;
  if (!(typeof id === 'string' && id.length > 0 && id.length <= 128 && !/[\u0000-\u001f\u007f]/u.test(id)) &&
      !(typeof id === 'number' && Number.isSafeInteger(id))) return;
  if (item.method === 'ping') return { jsonrpc: '2.0', id: id as string | number, result: {} };
  return { jsonrpc: '2.0', id: id as string | number, error: { code: -32601, message: 'Method not found' } };
}

/** Bound unsolicited requests per connection to prevent a server from flooding the client. */
export class McpServerRequestGuard {
  private count = 0;
  private window = Date.now();
  reply(message: unknown): McpServerReply | undefined {
    const reply = mcpServerReply(message);
    if (!reply) return;
    const now = Date.now();
    if (now - this.window >= 60_000) { this.window = now; this.count = 0; }
    if (++this.count > 64) throw new Error('MCP_SERVER_REQUEST_LIMIT');
    return reply;
  }
}
