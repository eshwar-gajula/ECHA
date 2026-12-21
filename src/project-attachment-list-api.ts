import { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { listProjectAttachments } from './project-attachment-list.js';

/** Mount behind gateway authentication. */
export function createProjectAttachmentListApi(db: DatabaseSync, knownSecrets: readonly string[] = []) {
  const app = new Hono();
  app.get('/v1/projects/:projectId/attachments', c => {
    c.header('cache-control', 'private, no-store');
    const query = new URL(c.req.url).searchParams;
    if ([...query.keys()].some(key => key !== 'limit' && key !== 'cursor') || query.getAll('limit').length > 1 || query.getAll('cursor').length > 1) {
      return c.json({ error: 'INVALID_ATTACHMENT_QUERY' }, 400);
    }
    const rawLimit = query.get('limit');
    if (rawLimit !== null && !/^(?:[1-9]|[1-9][0-9]|100)$/u.test(rawLimit)) return c.json({ error: 'INVALID_ATTACHMENT_LIMIT' }, 400);
    try {
      return c.json(listProjectAttachments(db, c.req.param('projectId'), rawLimit === null ? 50 : Number(rawLimit), query.get('cursor') ?? undefined, knownSecrets));
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (code === 'PROJECT_NOT_FOUND') return c.json({ error: code }, 404);
      if (code === 'INVALID_ATTACHMENT_CURSOR' || code === 'INVALID_ATTACHMENT_LIMIT') return c.json({ error: code }, 400);
      return c.json({ error: 'ATTACHMENT_LIST_FAILED' }, 500);
    }
  });
  return app;
}
