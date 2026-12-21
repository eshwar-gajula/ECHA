import { Hono } from 'hono';
import type { Store } from './storage.js';
import { connectMcp, mcpConfigurationFromEnvironment, type McpClient } from './mcp-config.js';
import { validResourceUri, validateMcpPromptArguments } from './mcp-resources.js';

/** Mount behind the owner gateway authentication. Returned prompt content is data
 * for inspection and is never inserted into a model conversation automatically. */
export function createMcpContentApi(store: Store, acquire: (projectId: string, transport: 'http' | 'stdio', parent: AbortSignal) =>
  { signal: AbortSignal; release: () => void; check: () => void } | null = (_projectId, _transport, signal) => ({ signal, release: () => {}, check: () => signal.throwIfAborted() })) {
  const app = new Hono();
  app.use('*', async (c, next) => { c.header('cache-control', 'private, no-store'); await next(); });
  const resolve = (projectId: string) => {
    const privacy = store.getProjectPrivacyPolicy(projectId);
    if (!privacy) return { error: 'PROJECT_NOT_FOUND', status: 404 } as const;
    const config = mcpConfigurationFromEnvironment();
    if (!config) return { error: 'MCP_NOT_CONFIGURED', status: 503 } as const;
    if (config.transport === 'http' && privacy.privacy !== 'cloud-assisted') return { error: 'PROJECT_PRIVACY_RESTRICTED', status: 403 } as const;
    return { config };
  };
  const stillAllowed = (projectId: string, transport: 'http' | 'stdio') => {
    const policy = store.getProjectPrivacyPolicy(projectId);
    return !!policy && (transport !== 'http' || policy.privacy === 'cloud-assisted');
  };
  const closeAndRelease = async (client: McpClient | undefined, lease: { release: () => void }) => {
    try { await client?.close(); } finally { lease.release(); }
  };
  const permitted = (lease: { check: () => void }, projectId: string, transport: 'http' | 'stdio') => {
    try { lease.check(); return stillAllowed(projectId, transport); } catch { return false; }
  };
  const revoked = (signal: AbortSignal) => signal.reason instanceof Error && signal.reason.message === 'PROJECT_PRIVACY_RESTRICTED';
  app.get('/v1/projects/:projectId/mcp/content', async c => {
    const resolved = resolve(c.req.param('projectId'));
    if ('error' in resolved) return c.json({ error: resolved.error }, resolved.status);
    const lease = acquire(c.req.param('projectId'), resolved.config.transport, c.req.raw.signal);
    if (!lease) return c.json({ error: 'PROJECT_PRIVACY_RESTRICTED' }, 403);
    let client: McpClient | undefined;
    try {
      client = await connectMcp(resolved.config, lease.signal);
      if (!permitted(lease, c.req.param('projectId'), resolved.config.transport)) return c.json({ error: 'PROJECT_PRIVACY_RESTRICTED' }, 403);
      return c.json({ resources: client.listResources(), prompts: client.listPrompts() });
    } catch { return revoked(lease.signal) ? c.json({ error: 'PROJECT_PRIVACY_RESTRICTED' }, 403) : lease.signal.aborted ? c.json({ error: 'MCP_REQUEST_CANCELLED' }, 409) : c.json({ error: 'MCP_UNAVAILABLE' }, 502); }
    finally { await closeAndRelease(client, lease); }
  });
  app.post('/v1/projects/:projectId/mcp/content/read', async c => {
    const resolved = resolve(c.req.param('projectId'));
    if ('error' in resolved) return c.json({ error: resolved.error }, resolved.status);
    const body: unknown = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 ||
        !('uri' in body) || !validResourceUri(body.uri)) return c.json({ error: 'MCP_ARGUMENTS_INVALID' }, 400);
    if (!resolved.config.policy.allowedResources?.includes(body.uri)) return c.json({ error: 'MCP_RESOURCE_DENIED' }, 403);
    const lease = acquire(c.req.param('projectId'), resolved.config.transport, c.req.raw.signal);
    if (!lease) return c.json({ error: 'PROJECT_PRIVACY_RESTRICTED' }, 403);
    let client: McpClient | undefined;
    try {
      client = await connectMcp(resolved.config, lease.signal);
      if (!permitted(lease, c.req.param('projectId'), resolved.config.transport)) return c.json({ error: 'PROJECT_PRIVACY_RESTRICTED' }, 403);
      const result = await client.readResource(body.uri, lease.signal);
      if (!permitted(lease, c.req.param('projectId'), resolved.config.transport)) return c.json({ error: 'PROJECT_PRIVACY_RESTRICTED' }, 403);
      return c.json(result);
    }
    catch { return revoked(lease.signal) ? c.json({ error: 'PROJECT_PRIVACY_RESTRICTED' }, 403) : lease.signal.aborted ? c.json({ error: 'MCP_REQUEST_CANCELLED' }, 409) : c.json({ error: 'MCP_CONTENT_UNAVAILABLE' }, 502); }
    finally { await closeAndRelease(client, lease); }
  });
  app.post('/v1/projects/:projectId/mcp/content/prompt', async c => {
    const resolved = resolve(c.req.param('projectId'));
    if ('error' in resolved) return c.json({ error: resolved.error }, resolved.status);
    const body: unknown = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 2 ||
        !('name' in body) || typeof body.name !== 'string' || !('arguments' in body) ||
        !body.arguments || typeof body.arguments !== 'object' || Array.isArray(body.arguments)) return c.json({ error: 'MCP_ARGUMENTS_INVALID' }, 400);
    if (!resolved.config.policy.allowedPrompts?.includes(body.name)) return c.json({ error: 'MCP_PROMPT_DENIED' }, 403);
    const lease = acquire(c.req.param('projectId'), resolved.config.transport, c.req.raw.signal);
    if (!lease) return c.json({ error: 'PROJECT_PRIVACY_RESTRICTED' }, 403);
    let client: McpClient | undefined;
    try {
      client = await connectMcp(resolved.config, lease.signal);
      if (!permitted(lease, c.req.param('projectId'), resolved.config.transport)) return c.json({ error: 'PROJECT_PRIVACY_RESTRICTED' }, 403);
      const prompt = client.listPrompts().find(p => p.name === body.name);
      if (!prompt) return c.json({ error: 'MCP_PROMPT_DENIED' }, 403);
      validateMcpPromptArguments(prompt, body.arguments as Record<string, unknown>);
      const result = await client.getPrompt(body.name, body.arguments as Record<string, unknown>, lease.signal);
      if (!permitted(lease, c.req.param('projectId'), resolved.config.transport)) return c.json({ error: 'PROJECT_PRIVACY_RESTRICTED' }, 403);
      return c.json(result);
    } catch (error) {
      if (error instanceof Error && error.message === 'MCP_ARGUMENTS_INVALID') return c.json({ error: error.message }, 400);
      if (error instanceof Error && error.message === 'MCP_CREDENTIAL_DISCLOSURE_DENIED') return c.json({ error: 'MCP_CREDENTIAL_DISCLOSURE_DENIED' }, 403);
      return revoked(lease.signal) ? c.json({ error: 'PROJECT_PRIVACY_RESTRICTED' }, 403) : lease.signal.aborted ? c.json({ error: 'MCP_REQUEST_CANCELLED' }, 409) : c.json({ error: 'MCP_CONTENT_UNAVAILABLE' }, 502);
    } finally { await closeAndRelease(client, lease); }
  });
  return app;
}
