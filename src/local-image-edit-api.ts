import { Hono } from 'hono';
import type { Store } from './storage.js';
import type { createLocalImageEditor } from './local-image-edit.js';
import { inspectLocalImage } from './local-image-transform.js';
import { Value } from 'typebox/value';
import { localImageEditOptionsSchema } from './local-image-contracts.js';

type Editor = ReturnType<typeof createLocalImageEditor>;
const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
const MAX_REQUEST_BYTES = MAX_SOURCE_BYTES + 16 * 1024;

/** Read to a fixed ceiling before invoking the multipart parser. */
async function readForm(request: Request): Promise<FormData> {
  const contentType = request.headers.get('content-type') ?? '';
  if (contentType.length > 256 || !/^multipart\/form-data\s*;/iu.test(contentType) || !request.body) throw new Error('INVALID_IMAGE_REQUEST');
  const length = request.headers.get('content-length');
  if (length && (!/^\d+$/u.test(length) || Number(length) > MAX_REQUEST_BYTES)) throw new Error('IMAGE_REQUEST_TOO_LARGE');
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
      if (size > MAX_REQUEST_BYTES) throw new Error('IMAGE_REQUEST_TOO_LARGE');
      chunks.push(part.value);
    }
    // Parsing operates only on the bounded copy, never directly on the request stream.
    return await new Response(new Uint8Array(Buffer.concat(chunks)), { headers: { 'content-type': contentType } }).formData();
  } catch (error) {
    request.signal.throwIfAborted();
    if (error instanceof Error && error.message === 'IMAGE_REQUEST_TOO_LARGE') throw error;
    throw new Error('INVALID_IMAGE_REQUEST');
  } finally {
    request.signal.removeEventListener('abort', abort);
    void reader.cancel().catch(() => {});
  }
}

function validOptions(value: unknown): value is { prompt: string; width: number; height: number; steps: number; denoising: number; seed?: number } {
  if (!Value.Check(localImageEditOptionsSchema, value)) return false;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return Object.keys(v).every(key => ['prompt', 'width', 'height', 'steps', 'denoising', 'seed'].includes(key)) &&
    typeof v.prompt === 'string' && !!v.prompt.trim() && v.prompt.length <= 2000 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(v.prompt) &&
    typeof v.width === 'number' && Number.isInteger(v.width) && v.width >= 256 && v.width <= 1024 && v.width % 8 === 0 &&
    typeof v.height === 'number' && Number.isInteger(v.height) && v.height >= 256 && v.height <= 1024 && v.height % 8 === 0 &&
    typeof v.steps === 'number' && Number.isInteger(v.steps) && v.steps >= 1 && v.steps <= 50 &&
    typeof v.denoising === 'number' && Number.isFinite(v.denoising) && v.denoising >= 0 && v.denoising <= 1 &&
    (v.seed === undefined || (typeof v.seed === 'number' && Number.isSafeInteger(v.seed) && v.seed >= 0 && v.seed <= 2147483647));
}

/** Mount behind the authenticated project gateway. Filenames are ignored and never used as paths. */
export function createLocalImageEditApi(store: Pick<Store, 'getProject'>, editor: Editor) {
  const app = new Hono();
  app.use('/v1/projects/:projectId/images/edit', async (c, next) => { c.header('cache-control', 'private, no-store'); await next(); });
  app.use('/v1/projects/:projectId/images/edit/status', async (c, next) => { c.header('cache-control', 'private, no-store'); await next(); });
  app.get('/v1/projects/:projectId/images/edit/status', c => {
    if (!store.getProject(c.req.param('projectId'))) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_IMAGE_REQUEST' }, 400);
    return c.json({ configured: editor.configured });
  });
  app.post('/v1/projects/:projectId/images/edit', async c => {
    if (!store.getProject(c.req.param('projectId'))) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_IMAGE_REQUEST' }, 400);
    try {
      const form = await readForm(c.req.raw);
      if ([...form.keys()].some(key => key !== 'source' && key !== 'options') ||
          form.getAll('source').length !== 1 || form.getAll('options').length !== 1) throw new Error('INVALID_IMAGE_REQUEST');
      const source = form.get('source'), raw = form.get('options');
      if (source instanceof File && source.size > MAX_SOURCE_BYTES) throw new Error('IMAGE_REQUEST_TOO_LARGE');
      if (!(source instanceof File) || !['image/png', 'image/jpeg'].includes(source.type) ||
          typeof raw !== 'string' || Buffer.byteLength(raw, 'utf8') > 12_000) throw new Error('INVALID_IMAGE_REQUEST');
      let options: unknown;
      try { options = JSON.parse(raw); } catch { throw new Error('INVALID_IMAGE_REQUEST'); }
      if (!validOptions(options)) throw new Error('IMAGE_EDIT_INPUT_INVALID');
      const bytes = new Uint8Array(await source.arrayBuffer());
      let info: ReturnType<typeof inspectLocalImage>;
      try { info = inspectLocalImage(bytes); } catch { throw new Error('IMAGE_EDIT_INPUT_INVALID'); }
      if ((info.format === 'png' ? 'image/png' : 'image/jpeg') !== source.type) throw new Error('IMAGE_EDIT_INPUT_INVALID');
      c.req.raw.signal.throwIfAborted();
      if (!editor.configured) return c.json({ error: 'IMAGE_EDITOR_NOT_CONFIGURED' }, 503);
      const result = await editor.edit({ ...options, source: bytes }, c.req.raw.signal);
      c.req.raw.signal.throwIfAborted();
      c.header('content-type', 'image/png');
      c.header('x-image-width', String(result.width));
      c.header('x-image-height', String(result.height));
      return c.body(new Uint8Array(result.bytes));
    } catch (error) {
      if (c.req.raw.signal.aborted) return c.json({ error: 'IMAGE_EDIT_CANCELLED' }, 408);
      const code = error instanceof Error ? error.message : '';
      if (code === 'IMAGE_REQUEST_TOO_LARGE') return c.json({ error: code }, 413);
      if (code === 'INVALID_IMAGE_REQUEST' || code === 'IMAGE_EDIT_INPUT_INVALID') return c.json({ error: code }, 400);
      if (code === 'IMAGE_EDIT_BUSY') return c.json({ error: code }, 409);
      if (code === 'IMAGE_EDIT_RESPONSE_INVALID') return c.json({ error: code }, 502);
      if (error instanceof Error && error.name === 'TimeoutError') return c.json({ error: 'IMAGE_EDIT_TIMEOUT' }, 504);
      return c.json({ error: 'IMAGE_EDITOR_UNAVAILABLE' }, 503);
    }
  });
  return app;
}
