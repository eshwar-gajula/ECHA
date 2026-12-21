import { Hono } from 'hono';
import { renderArtifactDiagram } from './artifact-diagram.js';
import type { Store } from './storage.js';

const MAX_BYTES = 32 * 1024;

async function readDiagram(request: Request): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/iu.test(request.headers.get('content-type') ?? '') || !request.body)
    throw new Error('ARTIFACT_DIAGRAM_INVALID');
  const length = request.headers.get('content-length');
  if (length && (!/^\d+$/u.test(length) || Number(length) > MAX_BYTES)) throw new Error('ARTIFACT_DIAGRAM_TOO_LARGE');
  const reader = request.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  const abort = () => { void reader.cancel().catch(() => {}); };
  request.signal.addEventListener('abort', abort, { once: true });
  try {
    for (;;) {
      request.signal.throwIfAborted();
      const part = await reader.read();
      request.signal.throwIfAborted();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_BYTES) throw new Error('ARTIFACT_DIAGRAM_TOO_LARGE');
      chunks.push(part.value);
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))) as unknown;
  } catch (error) {
    request.signal.throwIfAborted();
    if (error instanceof Error && error.message === 'ARTIFACT_DIAGRAM_TOO_LARGE') throw error;
    throw new Error('ARTIFACT_DIAGRAM_INVALID');
  } finally {
    request.signal.removeEventListener('abort', abort);
    void reader.cancel().catch(() => {});
  }
}

/** Mount behind the authenticated project API. Diagram text is escaped by the renderer. */
export function createArtifactDiagramApi(store: Pick<Store, 'getProject'>) {
  const app = new Hono();
  app.use('/v1/projects/:projectId/artifacts/diagrams/export.svg', async (c, next) => {
    c.header('cache-control', 'private, no-store');
    c.header('x-content-type-options', 'nosniff');
    c.header('content-security-policy', "sandbox; default-src 'none'");
    await next();
  });
  app.post('/v1/projects/:projectId/artifacts/diagrams/export.svg', async c => {
    if (!store.getProject(c.req.param('projectId'))) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);
    if (new URL(c.req.url).search) return c.json({ error: 'ARTIFACT_DIAGRAM_INVALID' }, 400);
    try {
      const diagram = await readDiagram(c.req.raw);
      c.req.raw.signal.throwIfAborted();
      const { svg } = renderArtifactDiagram(diagram);
      c.header('content-type', 'image/svg+xml; charset=utf-8');
      c.header('content-disposition', 'attachment; filename="diagram.svg"');
      return c.body(svg);
    } catch (error) {
      if (c.req.raw.signal.aborted) return c.json({ error: 'ARTIFACT_DIAGRAM_CANCELLED' }, 408);
      const code = error instanceof Error ? error.message : '';
      if (code === 'ARTIFACT_DIAGRAM_TOO_LARGE') return c.json({ error: code }, 413);
      if (code === 'ARTIFACT_DIAGRAM_INVALID') return c.json({ error: code }, 400);
      return c.json({ error: 'ARTIFACT_DIAGRAM_EXPORT_FAILED' }, 500);
    }
  });
  return app;
}
