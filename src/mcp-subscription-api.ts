import { Hono } from 'hono';
import { randomUUID } from 'node:crypto';
import type { Store } from './storage.js';
import { connectMcp, mcpConfigurationFromEnvironment, type McpClient } from './mcp-config.js';
import { validResourceUri } from './mcp-resources.js';

type Lease = { signal: AbortSignal; release: () => void; check: () => void };
type Session = { projectId: string; controller: AbortController; client: McpClient; lease: Lease;
  stop: () => Promise<void>; timer: ReturnType<typeof setTimeout>; stream?: ReadableStreamDefaultController<Uint8Array>; closed: boolean; dirty: boolean };

/** Mount behind gateway authentication. Subscriptions end on disconnect, revocation or expiry. */
export function createMcpSubscriptionApi(store: Store, acquire: (projectId: string, transport: 'http' | 'stdio', signal: AbortSignal) => Lease | null,
  lifetimeMs = 300_000) {
  const app = new Hono();
  const sessions = new Map<string, Session>();
  const pending = new Map<string, Set<AbortController>>();
  let disposed = false;
  const encoder = new TextEncoder();
  const frame = (event: string) => encoder.encode('event: ' + event + '\ndata: {}\n\n');
  const close = async (id: string) => {
    const session = sessions.get(id);
    if (!session || session.closed) return;
    session.closed = true; sessions.delete(id); clearTimeout(session.timer);
    try { session.stream?.close(); } catch { /* Stream already cancelled. */ }
    // Unsubscribe while the transport is still available, then release the lease.
    if (!session.lease.signal.aborted) await session.stop().catch(() => {});
    const revoked = session.lease.signal.aborted;
    session.controller.abort();
    await session.client.close(revoked).catch(() => {}); session.lease.release();
  };
  app.use('*', async (c, next) => { c.header('cache-control', 'private, no-store'); await next(); });
  app.post('/v1/projects/:projectId/mcp/subscriptions', async c => {
    const projectId = c.req.param('projectId'), privacy = store.getProjectPrivacyPolicy(projectId);
    if (!privacy) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);
    const config = mcpConfigurationFromEnvironment();
    if (!config) return c.json({ error: 'MCP_NOT_CONFIGURED' }, 503);
    if (config.transport === 'http' && privacy.privacy !== 'cloud-assisted') return c.json({ error: 'PROJECT_PRIVACY_RESTRICTED' }, 403);
    const body: unknown = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 || !('uri' in body) || !validResourceUri(body.uri))
      return c.json({ error: 'MCP_ARGUMENTS_INVALID' }, 400);
    const uri = body.uri;
    if (!config.policy.allowedResources?.includes(uri)) return c.json({ error: 'MCP_RESOURCE_DENIED' }, 403);
    const pendingCount = [...pending.values()].reduce((count, items) => count + items.size, 0);
    if (disposed || sessions.size + pendingCount >= 16 || [...sessions.values()].filter(s => s.projectId === projectId).length + (pending.get(projectId)?.size ?? 0) >= 4) return c.json({ error: 'MCP_SUBSCRIPTION_LIMIT' }, 429);
    const controller = new AbortController();
    const group = pending.get(projectId) ?? new Set<AbortController>();
    group.add(controller); pending.set(projectId, group);
    const cancelCreation = () => controller.abort();
    c.req.raw.signal.addEventListener('abort', cancelCreation, { once: true });
    if (c.req.raw.signal.aborted) cancelCreation();
    // The HTTP request ends after creation. The session owns its independent cancellation scope.
    const lease = acquire(projectId, config.transport, controller.signal);
    if (!lease) { group.delete(controller); if (!group.size) pending.delete(projectId); c.req.raw.signal.removeEventListener('abort', cancelCreation); return c.json({ error: 'PROJECT_PRIVACY_RESTRICTED' }, 403); }
    const id = randomUUID(); let client: McpClient | undefined, stop: (() => Promise<void>) | undefined, dirty = false, disconnected = false;
    try {
      client = await connectMcp(config, lease.signal);
      stop = await client.subscribeResource(uri, () => {
        const session = sessions.get(id), stream = session?.stream;
        try { lease.check(); } catch { void close(id); return; }
        if (!stream) { if (session) session.dirty = true; else dirty = true; return; }
        if (stream) try {
          // A slow consumer must not accumulate an unbounded notification queue.
          if ((stream.desiredSize ?? 0) <= 0) { void close(id); return; }
          stream.enqueue(frame('resource-updated'));
        } catch { void close(id); }
      }, lease.signal, () => { disconnected = true; void close(id); });
      lease.check();
      if (disconnected) throw new Error('MCP_DISCONNECTED');
      const policy = store.getProjectPrivacyPolicy(projectId);
      if (!policy || config.transport === 'http' && policy.privacy !== 'cloud-assisted') throw new Error('PRIVACY_RESTRICTED');
      const timer = setTimeout(() => { void close(id); }, Math.min(Math.max(lifetimeMs, 1), 300_000)); timer.unref();
      sessions.set(id, { projectId, controller, client, lease, stop, timer, closed: false, dirty });
      lease.signal.addEventListener('abort', () => { void close(id); }, { once: true });
      return c.json({ id, expiresInSeconds: Math.min(Math.max(lifetimeMs, 1), 300_000) / 1000 }, 201);
    } catch {
      const revoked = lease.signal.aborted;
      if (!revoked) await stop?.().catch(() => {});
      controller.abort(); await client?.close(revoked).catch(() => {}); lease.release();
      return c.json({ error: 'MCP_SUBSCRIPTION_UNAVAILABLE' }, 502);
    } finally {
      c.req.raw.signal.removeEventListener('abort', cancelCreation);
      group.delete(controller); if (!group.size) pending.delete(projectId);
    }
  });
  app.get('/v1/projects/:projectId/mcp/subscriptions/:id/events', c => {
    const id = c.req.param('id'), session = sessions.get(id);
    if (!session || session.projectId !== c.req.param('projectId') || session.stream) return c.json({ error: 'MCP_SUBSCRIPTION_NOT_FOUND' }, 404);
    try { session.lease.check(); } catch { void close(id); return c.json({ error: 'PROJECT_PRIVACY_RESTRICTED' }, 403); }
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { session.stream = controller; controller.enqueue(frame('connected')); if (session.dirty) { session.dirty = false; controller.enqueue(frame('resource-updated')); } },
      cancel() { void close(id); }
    }, { highWaterMark: 16, size: () => 1 });
    c.req.raw.signal.addEventListener('abort', () => { void close(id); }, { once: true });
    return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
  });
  app.delete('/v1/projects/:projectId/mcp/subscriptions/:id', async c => {
    const id = c.req.param('id'), session = sessions.get(id);
    if (!session || session.projectId !== c.req.param('projectId')) return c.json({ error: 'MCP_SUBSCRIPTION_NOT_FOUND' }, 404);
    await close(id); return c.body(null, 204);
  });
  return { app, dispose: async () => {
    disposed = true;
    for (const group of pending.values()) for (const controller of group) controller.abort();
    await Promise.all([...sessions.keys()].map(close));
  } };
}
