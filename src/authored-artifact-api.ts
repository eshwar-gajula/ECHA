import { Hono } from 'hono';
import { Type } from 'typebox';
import { Value } from 'typebox/value';
import { projectArtifactResponseSchema } from './artifacts.js';
import type { Store } from './storage.js';

const inputSchema = Type.Object({ kind: Type.Union([Type.Literal('chart'), Type.Literal('diagram'), Type.Literal('document')]),
  data: Type.Unknown() }, { additionalProperties: false });

export function createAuthoredArtifactApi(store: Store) {
  const app = new Hono();
  app.post('/v1/projects/:projectId/artifacts/authored', async c => {
    const body: unknown = await c.req.json().catch(() => null);
    if (!Value.Check(inputSchema, body)) return c.json({ error: 'INVALID_AUTHORED_ARTIFACT' }, 400);
    const key = c.req.header('idempotency-key');
    if (!key || !/^[A-Za-z0-9_-]{1,128}$/u.test(key)) return c.json({ error: 'INVALID_IDEMPOTENCY_KEY' }, 400);
    try {
      const result = store.createAuthoredProjectArtifact(c.req.param('projectId'), body.kind, body.data, key);
      if (!result) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);
      c.header('cache-control', 'private, no-store');
      return Value.Check(projectArtifactResponseSchema, { artifact: result.artifact })
        ? c.json({ artifact: result.artifact }, result.created ? 201 : 200)
        : c.json({ error: 'PROJECT_ARTIFACT_RESPONSE_INVALID' }, 500);
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (code === 'IDEMPOTENCY_CONFLICT') return c.json({ error: code }, 409);
      if (['ARTIFACT_CHART_INVALID', 'ARTIFACT_DIAGRAM_INVALID', 'INVALID_AUTHORED_ARTIFACT', 'INVALID_IDEMPOTENCY_KEY',
        'PROJECT_ARTIFACT_CONTENT_INVALID'].includes(code)) return c.json({ error: 'INVALID_AUTHORED_ARTIFACT' }, 400);
      throw error;
    }
  });
  return app;
}
