import { Hono } from 'hono';
import type { Store } from './storage.js';
import type { createLocalVideoFrameExtractor } from './local-video-frames.js';

type Extractor = ReturnType<typeof createLocalVideoFrameExtractor>;
const MAX_VIDEO_BYTES = 32 * 1024 * 1024;

async function readVideo(request: Request): Promise<Uint8Array> {
  if (!/^video\/mp4(?:\s*;|$)/iu.test(request.headers.get('content-type') ?? '') || !request.body)
    throw new Error('VIDEO_FRAME_INPUT_INVALID');
  const length = request.headers.get('content-length');
  if (length && (!/^\d+$/u.test(length) || Number(length) > MAX_VIDEO_BYTES)) throw new Error('VIDEO_UPLOAD_TOO_LARGE');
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
      if (size > MAX_VIDEO_BYTES) throw new Error('VIDEO_UPLOAD_TOO_LARGE');
      chunks.push(part.value);
    }
    return Buffer.concat(chunks);
  } finally {
    request.signal.removeEventListener('abort', abort);
    void reader.cancel().catch(() => {});
  }
}

/** Mount behind the authenticated project gateway. Input and output are never persisted. */
export function createLocalVideoFramesApi(store: Pick<Store, 'getProject'>, extractor: Extractor) {
  const app = new Hono();
  app.use('/v1/projects/:projectId/video/frames', async (c, next) => {
    c.header('cache-control', 'private, no-store');
    c.header('x-content-type-options', 'nosniff');
    await next();
  });
  app.use('/v1/projects/:projectId/video/frames/status', async (c, next) => {
    c.header('cache-control', 'private, no-store');
    await next();
  });
  app.get('/v1/projects/:projectId/video/frames/status', c => {
    if (!store.getProject(c.req.param('projectId'))) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);
    if (new URL(c.req.url).search) return c.json({ error: 'VIDEO_FRAME_INPUT_INVALID' }, 400);
    return c.json({ configured: extractor.configured });
  });
  app.post('/v1/projects/:projectId/video/frames', async c => {
    if (!store.getProject(c.req.param('projectId'))) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);
    const query = new URL(c.req.url).searchParams, values = query.getAll('seconds');
    if ([...query.keys()].some(key => key !== 'seconds') || values.length !== 1 ||
        !/^(?:0|[1-9][0-9]{0,3})(?:\.[0-9]{1,3})?$/u.test(values[0] ?? '') || Number(values[0]) > 3600)
      return c.json({ error: 'VIDEO_FRAME_INPUT_INVALID' }, 400);
    try {
      const bytes = await readVideo(c.req.raw);
      c.req.raw.signal.throwIfAborted();
      if (!extractor.configured) return c.json({ error: 'VIDEO_EXTRACTOR_NOT_CONFIGURED' }, 503);
      const frame = await extractor.extract({ bytes, seconds: Number(values[0]) }, c.req.raw.signal);
      c.req.raw.signal.throwIfAborted();
      c.header('content-type', 'image/png');
      c.header('x-image-width', String(frame.width));
      c.header('x-image-height', String(frame.height));
      return c.body(new Uint8Array(frame.bytes));
    } catch (error) {
      if (c.req.raw.signal.aborted) return c.json({ error: 'VIDEO_FRAME_CANCELLED' }, 408);
      const code = error instanceof Error ? error.message : '';
      if (code === 'VIDEO_UPLOAD_TOO_LARGE') return c.json({ error: code }, 413);
      if (code === 'VIDEO_FRAME_INPUT_INVALID') return c.json({ error: code }, 400);
      if (code === 'VIDEO_EXTRACTOR_BUSY') return c.json({ error: code }, 409);
      if (error instanceof Error && error.name === 'TimeoutError') return c.json({ error: 'VIDEO_FRAME_TIMEOUT' }, 504);
      if (code === 'VIDEO_EXTRACTOR_UNAVAILABLE') return c.json({ error: code }, 503);
      return c.json({ error: 'VIDEO_FRAME_EXTRACTION_FAILED' }, 422);
    }
  });
  return app;
}
