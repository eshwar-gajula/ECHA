import { Hono } from 'hono';
import type { Store } from './storage.js';
import type { createLocalImageGenerator, LocalImageGenerationRequest } from './local-image-generation.js';
import { Value } from 'typebox/value';
import { localImageGenerationInputSchema } from './local-image-contracts.js';

type Generator = ReturnType<typeof createLocalImageGenerator>;
const MAX_REQUEST_BYTES = 16_384;

async function readRequest(request: Request): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/iu.test(request.headers.get('content-type') ?? '') || !request.body) throw new Error('INVALID_IMAGE_REQUEST');
  const length = request.headers.get('content-length');
  if (length && (!/^\d+$/u.test(length) || Number(length) > MAX_REQUEST_BYTES)) throw new Error('IMAGE_REQUEST_TOO_LARGE');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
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
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))) as unknown;
  } catch (error) {
    request.signal.throwIfAborted();
    if (error instanceof Error && error.message === 'IMAGE_REQUEST_TOO_LARGE') throw error;
    throw new Error('INVALID_IMAGE_REQUEST');
  } finally {
    request.signal.removeEventListener('abort', abort);
    void reader.cancel().catch(() => {});
  }
}

function validInput(value: unknown): value is LocalImageGenerationRequest {
  if (!Value.Check(localImageGenerationInputSchema, value)) return false;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return Object.keys(v).every(key => ['prompt', 'width', 'height', 'steps', 'seed'].includes(key)) &&
    typeof v.prompt === 'string' && !!v.prompt.trim() && v.prompt.length <= 2000 &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(v.prompt) &&
    typeof v.width === 'number' && Number.isInteger(v.width) && v.width >= 256 && v.width <= 1024 && v.width % 8 === 0 &&
    typeof v.height === 'number' && Number.isInteger(v.height) && v.height >= 256 && v.height <= 1024 && v.height % 8 === 0 &&
    typeof v.steps === 'number' && Number.isInteger(v.steps) && v.steps >= 1 && v.steps <= 50 &&
    (v.seed === undefined || (typeof v.seed === 'number' && Number.isSafeInteger(v.seed) && v.seed >= 0 && v.seed <= 2147483647));
}

/** Mount behind the authenticated project API. Configuration is supplied by the local operator. */
export function createLocalImageGenerationApi(store: Pick<Store, 'getProject'>, generator: Generator) {
  const app = new Hono();
  app.use('/v1/projects/:projectId/images/generation/status', async (c, next) => { c.header('cache-control', 'private, no-store'); await next(); });
  app.use('/v1/projects/:projectId/images/generate', async (c, next) => { c.header('cache-control', 'private, no-store'); await next(); });
  app.get('/v1/projects/:projectId/images/generation/status', c => {
    if (!store.getProject(c.req.param('projectId'))) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_IMAGE_REQUEST' }, 400);
    return c.json({ configured: generator.configured });
  });
  app.post('/v1/projects/:projectId/images/generate', async c => {
    if (!store.getProject(c.req.param('projectId'))) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_IMAGE_REQUEST' }, 400);
    try {
      const body = await readRequest(c.req.raw);
      if (!validInput(body)) return c.json({ error: 'IMAGE_GENERATION_INPUT_INVALID' }, 400);
      if (!generator.configured) return c.json({ error: 'IMAGE_GENERATOR_NOT_CONFIGURED' }, 503);
      const result = await generator.generate(body, c.req.raw.signal);
      c.req.raw.signal.throwIfAborted();
      c.header('content-type', 'image/png');
      c.header('x-image-width', String(result.width));
      c.header('x-image-height', String(result.height));
      return c.body(new Uint8Array(result.bytes));
    } catch (error) {
      if (c.req.raw.signal.aborted) return c.json({ error: 'IMAGE_GENERATION_CANCELLED' }, 408);
      const code = error instanceof Error ? error.message : '';
      if (code === 'IMAGE_REQUEST_TOO_LARGE') return c.json({ error: code }, 413);
      if (code === 'INVALID_IMAGE_REQUEST' || code === 'IMAGE_GENERATION_INPUT_INVALID') return c.json({ error: code }, 400);
      if (code === 'IMAGE_GENERATION_BUSY') return c.json({ error: code }, 409);
      if (code === 'IMAGE_GENERATION_RESPONSE_INVALID') return c.json({ error: code }, 502);
      if (error instanceof Error && error.name === 'TimeoutError') return c.json({ error: 'IMAGE_GENERATION_TIMEOUT' }, 504);
      return c.json({ error: 'IMAGE_GENERATOR_UNAVAILABLE' }, 503);
    }
  });
  return app;
}
