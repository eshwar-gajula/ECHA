import { Hono } from 'hono';
import { Value } from 'typebox/value';
import type { Store } from './storage.js';
import { exportProjectWorkspace, workspaceExportRequestSchema } from './project-workspace-export.js';

/** Mount behind the authenticated gateway and supply its token for exact-value redaction. */
export function createProjectWorkspaceExportApi(store: Pick<Store, 'db' | 'getProject' | 'getProjectInstructions' | 'getProjectPrivacyPolicy'>, knownSecrets: readonly string[] = []) {
  const app = new Hono();
  app.post('/v1/projects/:projectId/workspace/export', async c => {
    c.header('cache-control', 'private, no-store');
    c.header('x-content-type-options', 'nosniff');
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_WORKSPACE_EXPORT_SCOPE' }, 400);
    if (!/^application\/json(?:\s*;|$)/iu.test(c.req.header('content-type') ?? '') || !c.req.raw.body) return c.json({ error: 'INVALID_WORKSPACE_EXPORT_SCOPE' }, 400);
    const length = c.req.header('content-length');
    if (length && (!/^\d+$/u.test(length) || Number(length) > 4096)) return c.json({ error: 'WORKSPACE_EXPORT_REQUEST_TOO_LARGE' }, 413);
    const reader = c.req.raw.body.getReader(), chunks: Uint8Array[] = [];
    const abort = () => { void reader.cancel().catch(() => {}); };
    c.req.raw.signal.addEventListener('abort', abort, { once: true });
    try {
      let size = 0;
      for (;;) {
        c.req.raw.signal.throwIfAborted();
        const part = await reader.read();
        c.req.raw.signal.throwIfAborted();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > 4096) return c.json({ error: 'WORKSPACE_EXPORT_REQUEST_TOO_LARGE' }, 413);
        chunks.push(part.value);
      }
      let input: unknown;
      try { input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
      catch { return c.json({ error: 'INVALID_WORKSPACE_EXPORT_SCOPE' }, 400); }
      if (!Value.Check(workspaceExportRequestSchema, input)) return c.json({ error: 'INVALID_WORKSPACE_EXPORT_SCOPE' }, 400);
      const result = exportProjectWorkspace(store, c.req.param('projectId'), input, knownSecrets);
      if (!result) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);
      c.header('content-disposition', 'attachment; filename="echa-workspace-metadata.json"');
      return c.json(result);
    } catch (error) {
      if (c.req.raw.signal.aborted) return c.json({ error: 'WORKSPACE_EXPORT_CANCELLED' }, 408);
      if (error instanceof Error && error.message === 'WORKSPACE_EXPORT_TOO_LARGE') return c.json({ error: error.message }, 413);
      return c.json({ error: 'WORKSPACE_EXPORT_FAILED' }, 500);
    } finally {
      c.req.raw.signal.removeEventListener('abort', abort);
      void reader.cancel().catch(() => {});
    }
  });
  return app;
}
