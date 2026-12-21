/** Explicitly configured MCP resources and prompts are untrusted server data. */
export type McpResource = { uri: string; name: string; description?: string; mimeType?: string };
export type McpPrompt = { name: string; description?: string; arguments?: Array<{ name: string; description?: string; required?: boolean }> };
export type McpContentPolicy = { allowedResources?: readonly string[]; allowedPrompts?: readonly string[] };

const label = (v: unknown, max = 200): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/u.test(v);
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export function validResourceUri(v: unknown): v is string {
  if (!label(v, 1000)) return false;
  try { const uri = new URL(v); return !uri.username && !uri.password && !uri.hash && !uri.search && !!uri.protocol; } catch { return false; }
}
export async function discoverMcpContent(policy: McpContentPolicy, capabilities: unknown,
  request: (method: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>, signal?: AbortSignal) {
  const resources: McpResource[] = [], prompts: McpPrompt[] = [];
  for (const [kind, allowed] of [['resources', policy.allowedResources], ['prompts', policy.allowedPrompts]] as const) {
    if (!allowed?.length || !object(capabilities) || !object(capabilities[kind])) continue;
    const cursors = new Set<string>(); let cursor: string | undefined;
    for (let page = 0; page < 8; page++) {
      signal?.throwIfAborted();
      const response = await request(kind + '/list', cursor ? { cursor } : {}, signal);
      if (!object(response) || !Array.isArray(response[kind]) || response[kind].length > 256) throw new Error('MCP_CONTENT_INVALID');
      for (const item of response[kind]) {
        if (!object(item) || !label(item.name) || (item.description !== undefined && !label(item.description, 1000))) continue;
        if (kind === 'resources' && validResourceUri(item.uri) && allowed.includes(item.uri) && !resources.some(r => r.uri === item.uri)) {
          resources.push({ uri: item.uri, name: item.name, ...(typeof item.description === 'string' ? { description: item.description } : {}), ...(label(item.mimeType) ? { mimeType: item.mimeType } : {}) });
        }
        if (kind === 'prompts' && allowed.includes(item.name) && !prompts.some(p => p.name === item.name)) {
          if (item.arguments !== undefined && (!Array.isArray(item.arguments) || item.arguments.length > 32 || item.arguments.some(a =>
            !object(a) || !label(a.name) || (a.required !== undefined && typeof a.required !== 'boolean') || (a.description !== undefined && !label(a.description, 1000))))) continue;
          prompts.push({ name: item.name, ...(typeof item.description === 'string' ? { description: item.description } : {}),
            ...(Array.isArray(item.arguments) ? { arguments: item.arguments.map(a => ({ name: a.name as string, ...(typeof a.description === 'string' ? { description: a.description } : {}), ...(typeof a.required === 'boolean' ? { required: a.required } : {}) })) } : {}) });
        }
      }
      if (response.nextCursor === undefined) break;
      if (!label(response.nextCursor, 1000) || cursors.has(response.nextCursor) || page === 7) throw new Error('MCP_CONTENT_INVALID');
      cursor = response.nextCursor; cursors.add(cursor);
    }
  }
  return { resources, prompts };
}

export function validateMcpPromptArguments(prompt: McpPrompt, args: Record<string, unknown>): void {
  if (!object(args) || Object.keys(args).length > 32) throw new Error('MCP_ARGUMENTS_INVALID');
  const definitions = prompt.arguments ?? [];
  if (new Set(definitions.map(a => a.name)).size !== definitions.length ||
      definitions.some(a => a.required && !Object.hasOwn(args, a.name)) ||
      Object.entries(args).some(([key, value]) => !definitions.some(a => a.name === key) || typeof value !== 'string' || value.length > 4000 || /[\u0000-\u001f\u007f]/u.test(value))) throw new Error('MCP_ARGUMENTS_INVALID');
}

export function validateMcpContentResult(value: unknown, resourceUri?: string): Record<string, unknown> {
  if (!object(value) || Buffer.byteLength(JSON.stringify(value), 'utf8') > 262_144) throw new Error('MCP_CONTENT_INVALID');
  if (resourceUri !== undefined) {
    if (!Array.isArray(value.contents) || value.contents.length > 64 || value.contents.some(item =>
      !object(item) || item.uri !== resourceUri ||
      !(typeof item.text === 'string' && item.blob === undefined || typeof item.blob === 'string' && item.text === undefined))) throw new Error('MCP_CONTENT_INVALID');
    // Never pass opaque binary data through the text inspection endpoint.
    if (value.contents.some(item => object(item) && item.blob !== undefined)) throw new Error('MCP_CONTENT_INVALID');
    return { contents: value.contents.map(item => ({ uri: resourceUri, text: (item as Record<string, unknown>).text,
      ...(label((item as Record<string, unknown>).mimeType) ? { mimeType: (item as Record<string, unknown>).mimeType } : {}) })) };
  }
  if (!Array.isArray(value.messages) || value.messages.length > 64 || value.messages.some(item =>
    !object(item) || !['user', 'assistant'].includes(String(item.role)) || !object(item.content) ||
    item.content.type !== 'text' || typeof item.content.text !== 'string')) throw new Error('MCP_CONTENT_INVALID');
  return { messages: value.messages.map(item => ({ role: item.role, content: { type: 'text', text: item.content.text } })) };
}
