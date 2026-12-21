import { Hono } from 'hono';
import { ArtifactRasterError, renderArtifactPng } from './artifact-raster.js';
import type { Store } from './storage.js';

const MAX_REQUEST_BYTES = 32 * 1024;

async function readInput(request: Request): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/iu.test(request.headers.get('content-type') ?? '') || !request.body) throw new Error('INVALID');
  const length = request.headers.get('content-length');
  if (length && (!/^\d+$/u.test(length) || Number(length) > MAX_REQUEST_BYTES)) throw new Error('TOO_LARGE');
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
      if (size > MAX_REQUEST_BYTES) throw new Error('TOO_LARGE');
      chunks.push(part.value);
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))) as unknown;
  } catch (error) {
    request.signal.throwIfAborted();
    if (error instanceof Error && error.message === 'TOO_LARGE') throw error;
    throw new Error('INVALID');
  } finally {
    request.signal.removeEventListener('abort', abort);
    void reader.cancel().catch(() => {});
  }
}

/** Mount behind the authenticated project API. */
export function createArtifactRasterApi(store: Pick<Store, 'getProject'>) {
  const app = new Hono();
  for (const kind of ['chart', 'diagram'] as const) {
    app.post(`/v1/projects/:projectId/artifacts/${kind}s/export.png`, async c => {
      c.header('cache-control', 'private, no-store');
      c.header('x-content-type-options', 'nosniff');
      if (!store.getProject(c.req.param('projectId'))) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);
      if (new URL(c.req.url).search) return c.json({ error: 'ARTIFACT_RASTER_INVALID' }, 400);
      try {
        const input = await readInput(c.req.raw);
        const { bytes } = await renderArtifactPng(kind, input, { signal: c.req.raw.signal });
        c.header('content-type', 'image/png');
        c.header('content-disposition', `attachment; filename="${kind}.png"`);
        return c.body(Uint8Array.from(bytes));
      } catch (error) {
        if (c.req.raw.signal.aborted || (error instanceof ArtifactRasterError && error.code === 'ARTIFACT_RASTER_CANCELLED')) return c.json({ error: 'ARTIFACT_RASTER_CANCELLED' }, 408);
        if (error instanceof Error && error.message === 'TOO_LARGE') return c.json({ error: 'ARTIFACT_RASTER_TOO_LARGE' }, 413);
        if ((error instanceof Error && error.message === 'INVALID') || (error instanceof ArtifactRasterError && error.code === 'ARTIFACT_RASTER_INVALID')) return c.json({ error: 'ARTIFACT_RASTER_INVALID' }, 400);
        if (error instanceof ArtifactRasterError && error.code === 'ARTIFACT_RASTER_TIMEOUT') return c.json({ error: error.code }, 504);
        return c.json({ error: 'ARTIFACT_RASTER_EXPORT_FAILED' }, 500);
      }
    });
  }
  return app;
}
