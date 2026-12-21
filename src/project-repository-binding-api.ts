import { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { Value } from 'typebox/value';
import { getProjectRepositoryBinding, projectRepositoryBindingUpdateSchema, setProjectRepositoryBinding } from './project-repository-binding.js';

/** Mount behind the authenticated gateway. The configured root is supplied by the host. */
export function createProjectRepositoryBindingApi(db: DatabaseSync, allowedRoot: () => Promise<string>) {
  const app = new Hono();
  const failure = (error: unknown): { code: string; status: 400 | 403 | 404 | 409 | 408 | 500 } => {
    const code = error instanceof Error ? error.message : '';
    if (code === 'PROJECT_NOT_FOUND') return { code, status: 404 };
    if (code === 'INVALID_REPOSITORY_BINDING') return { code, status: 400 };
    if (code === 'WORKSPACE_NOT_AUTHORIZED') return { code, status: 403 };
    if (code === 'WORKSPACE_ROOT_CHANGED' || code === 'REPOSITORY_UNAVAILABLE' || code === 'REPOSITORY_BINDING_REVISION_EXHAUSTED') return { code, status: 409 };
    return { code: 'REPOSITORY_BINDING_UPDATE_FAILED', status: 500 };
  };
  app.get('/v1/projects/:projectId/repository-binding', c => {
    c.header('cache-control', 'private, no-store');
    try { return c.json(getProjectRepositoryBinding(db, c.req.param('projectId'))); }
    catch (error) { const result = failure(error); return c.json({ error: result.code }, result.status); }
  });
  app.put('/v1/projects/:projectId/repository-binding', async c => {
    c.header('cache-control', 'private, no-store');
    const body: unknown = await c.req.json().catch(() => null);
    if (!Value.Check(projectRepositoryBindingUpdateSchema, body)) return c.json({ error: 'INVALID_REPOSITORY_BINDING' }, 400);
    try {
      const root = body.workspaceRoot === null ? '' : await allowedRoot().catch(() => { throw new Error('WORKSPACE_NOT_AUTHORIZED'); });
      const result = await setProjectRepositoryBinding(db, c.req.param('projectId'), body, root, c.req.raw.signal);
      return result ? c.json(result) : c.json({ error: 'REPOSITORY_BINDING_CONFLICT' }, 409);
    } catch (error) {
      if (c.req.raw.signal.aborted) return c.json({ error: 'REPOSITORY_BINDING_CANCELLED' }, 408);
      const result = failure(error); return c.json({ error: result.code }, result.status);
    }
  });
  return app;
}
