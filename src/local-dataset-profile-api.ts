import { Hono } from 'hono';
import { profileLocalDataset } from './local-dataset-profile.js';
import type { Store } from './storage.js';

const MAX_BYTES = 2 * 1024 * 1024;

async function readDataset(request: Request, format: 'csv' | 'tsv'): Promise<Uint8Array> {
  const mediaType = (request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  if (mediaType !== (format === 'csv' ? 'text/csv' : 'text/tab-separated-values') || !request.body)
    throw new Error('DATASET_INPUT_INVALID');
  const length = request.headers.get('content-length');
  if (length && (!/^\d+$/u.test(length) || Number(length) > MAX_BYTES)) throw new Error('DATASET_LIMIT_EXCEEDED');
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
      if (size > MAX_BYTES) throw new Error('DATASET_LIMIT_EXCEEDED');
      chunks.push(part.value);
    }
    return Buffer.concat(chunks);
  } finally {
    request.signal.removeEventListener('abort', abort);
    void reader.cancel().catch(() => {});
  }
}

/** Mount behind the authenticated project gateway. Dataset content is never persisted. */
export function createLocalDatasetProfileApi(store: Pick<Store, 'getProject'>) {
  const app = new Hono();
  app.use('/v1/projects/:projectId/datasets/profile', async (c, next) => {
    c.header('cache-control', 'private, no-store');
    c.header('x-content-type-options', 'nosniff');
    await next();
  });
  app.post('/v1/projects/:projectId/datasets/profile', async c => {
    if (!store.getProject(c.req.param('projectId'))) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);
    const query = new URL(c.req.url).searchParams, formats = query.getAll('format');
    const format = formats[0];
    if ([...query.keys()].some(key => key !== 'format') || formats.length !== 1 || (format !== 'csv' && format !== 'tsv'))
      return c.json({ error: 'DATASET_INPUT_INVALID' }, 400);
    try {
      const bytes = await readDataset(c.req.raw, format);
      const profile = await profileLocalDataset(bytes, format, c.req.raw.signal);
      c.req.raw.signal.throwIfAborted();
      return c.json({ profile });
    } catch (error) {
      if (c.req.raw.signal.aborted) return c.json({ error: 'DATASET_CANCELLED' }, 408);
      const code = error instanceof Error ? error.message : '';
      if (code === 'DATASET_LIMIT_EXCEEDED') return c.json({ error: code }, 413);
      if (code === 'DATASET_INPUT_INVALID' || code === 'DATASET_ROW_WIDTH_MISMATCH') return c.json({ error: code }, 400);
      return c.json({ error: 'DATASET_PROFILE_FAILED' }, 500);
    }
  });
  return app;
}
