import { Hono } from 'hono';
import { Type } from 'typebox';
import { Value } from 'typebox/value';
import type { Store } from './storage.js';
import { MAX_PROJECT_IMAGE_BYTES, ProjectImageAssets, validProjectImageTitle } from './project-image-assets.js';
import { inspectLocalImage } from './local-image-transform.js';
import { projectImageAssetIdSchema, projectImageAssetSchema } from './project-image-asset-contracts.js';
import { compareLocalImages } from './local-image-comparison.js';
import { imageCompareResponse } from './local-image-processing-contracts.js';
export { projectImageAssetSchema } from './project-image-asset-contracts.js';

const id = projectImageAssetIdSchema;
const assetResponse = Type.Object({ asset: projectImageAssetSchema }, { additionalProperties: false });
const listResponse = Type.Object({ assets: Type.Array(projectImageAssetSchema, { maxItems: 100 }) }, { additionalProperties: false });
const error = (description: string) => ({ description, content: { 'application/json': { schema: Type.Object({ error: Type.String() }, { additionalProperties: false }) } } });
const response = (description: string, schema: object) => ({ description, content: { 'application/json': { schema } } });
const errors = { 400: error('Invalid image or request'), 401: error('Authentication required'), 404: error('Project or image not found'),
  409: error('Idempotency conflict or capacity reached'), 413: error('Image exceeds size limit'), 500: error('Image unavailable') };
const project = { name: 'projectId', in: 'path', required: true, schema: id };
const image = { name: 'imageId', in: 'path', required: true, schema: id };
const base = '/v1/projects/{projectId}/image-assets';
const compareRequest = Type.Object({ firstId: id, secondId: id, difference: Type.Boolean(), consent: Type.Literal(true) }, { additionalProperties: false });
export const projectImageAssetOpenApiPaths = {
  [`${base}/compare`]: { parameters: [project], post: { operationId: 'compareProjectImages',
    description: 'Compares two saved images owned by the same project using the local pixel comparison worker.',
    requestBody: { required: true, content: { 'application/json': { schema: compareRequest } } },
    responses: { 200: response('Pixel comparison metrics', imageCompareResponse), 422: error('Image dimensions differ'),
      503: error('Comparison worker unavailable or busy'), ...errors } } },
  [base]: { parameters: [project], get: { operationId: 'listProjectImages', responses: { 200: response('Recent project images', listResponse), ...errors } },
    post: { operationId: 'saveProjectImage', parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: Type.String({ pattern: '^[A-Za-z0-9_-]{1,128}$' }) }],
      requestBody: { required: true, content: { 'multipart/form-data': { schema: Type.Object({ title: Type.String({ minLength: 1, maxLength: 100 }),
        image: Type.String({ format: 'binary' }) }, { additionalProperties: false }) } } },
      responses: { 201: response('Saved image', assetResponse), 200: response('Replayed save', assetResponse), ...errors } } },
  [`${base}/{imageId}`]: { parameters: [project, image], get: { operationId: 'getProjectImage', responses: {
    200: { description: 'Metadata-stripped PNG', content: { 'image/png': { schema: { type: 'string', format: 'binary' } } } }, ...errors } },
    delete: { operationId: 'deleteProjectImage', responses: { 204: { description: 'Image deleted' }, ...errors } } }
};

/** Mount behind gateway authentication and its bounded multipart body middleware. */
export function createProjectImageAssetsApi(store: Pick<Store, 'db' | 'getProject' | 'recordProjectImageActivity'>) {
  const app = new Hono(), assets = new ProjectImageAssets(store.db, (projectId, action, id) => store.recordProjectImageActivity(projectId, action, id));
  app.use('/v1/projects/:projectId/image-assets*', async (c, next) => { c.header('cache-control', 'private, no-store'); await next(); });
  app.get('/v1/projects/:projectId/image-assets', c => {
    const projectId = c.req.param('projectId');
    if (!store.getProject(projectId)) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);
    if (new URL(c.req.url).search) return c.json({ error: 'PROJECT_IMAGE_INVALID' }, 400);
    return c.json({ assets: assets.list(projectId) });
  });
  app.post('/v1/projects/:projectId/image-assets', async c => {
    const projectId = c.req.param('projectId'), key = c.req.header('idempotency-key') ?? '';
    if (!store.getProject(projectId)) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);
    if (new URL(c.req.url).search || !/^[A-Za-z0-9_-]{1,128}$/u.test(key) ||
        !/^multipart\/form-data\s*;/iu.test(c.req.header('content-type') ?? '')) return c.json({ error: 'PROJECT_IMAGE_INVALID' }, 400);
    try {
      const form = await c.req.raw.formData(), entries = [...form.entries()];
      const title = form.get('title'), image = form.get('image');
      if (entries.length !== 2 || form.getAll('title').length !== 1 || form.getAll('image').length !== 1 ||
          !validProjectImageTitle(title) || !(image instanceof Blob) || !['image/png', 'image/jpeg'].includes(image.type))
        return c.json({ error: 'PROJECT_IMAGE_INVALID' }, 400);
      if (image.size > MAX_PROJECT_IMAGE_BYTES) return c.json({ error: 'PROJECT_IMAGE_TOO_LARGE' }, 413);
      const bytes = new Uint8Array(await image.arrayBuffer());
      const format = inspectLocalImage(bytes).format;
      if (image.type !== (format === 'png' ? 'image/png' : 'image/jpeg')) return c.json({ error: 'PROJECT_IMAGE_INVALID' }, 400);
      const result = await assets.save(projectId, title, bytes, key, c.req.raw.signal);
      return c.json({ asset: result.asset }, result.created ? 201 : 200);
    } catch (error) {
      if (c.req.raw.signal.aborted) return c.json({ error: 'PROJECT_IMAGE_CANCELLED' }, 408);
      const code = error instanceof Error ? error.message : '';
      if (code === 'PROJECT_NOT_FOUND') return c.json({ error: code }, 404);
      if (['PROJECT_IMAGE_CONFLICT', 'PROJECT_IMAGE_CAPACITY'].includes(code)) return c.json({ error: code }, 409);
      return c.json({ error: 'PROJECT_IMAGE_INVALID' }, 400);
    }
  });
  app.post('/v1/projects/:projectId/image-assets/compare', async c => {
    const projectId = c.req.param('projectId');
    if (!store.getProject(projectId)) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);
    if (new URL(c.req.url).search || c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
      return c.json({ error: 'IMAGE_OPTIONS_INVALID' }, 400);
    }
    const body: unknown = await c.req.json().catch(() => null);
    if (!Value.Check(compareRequest, body) || body.firstId === body.secondId) return c.json({ error: 'IMAGE_INPUT_INVALID' }, 400);
    try {
      // Both reads enforce project ownership and integrity before any worker is started.
      const first = assets.get(projectId, body.firstId), second = assets.get(projectId, body.secondId);
      if (!first || !second) return c.json({ error: 'PROJECT_IMAGE_NOT_FOUND' }, 404);
      const { difference, ...metrics } = await compareLocalImages(first.bytes, second.bytes, { difference: body.difference }, c.req.raw.signal);
      const result = { ...metrics, ...(difference ? { differenceData: 'data:image/png;base64,' + Buffer.from(difference.bytes).toString('base64') } : {}) };
      return Value.Check(imageCompareResponse, result) ? c.json(result) : c.json({ error: 'IMAGE_COMPARISON_FAILED' }, 500);
    } catch (error) {
      if (c.req.raw.signal.aborted) return c.json({ error: 'REQUEST_CANCELLED' }, 408);
      const code = error instanceof Error ? error.message : '';
      if (code === 'IMAGE_COMPARISON_BUSY' || code === 'IMAGE_COMPARISON_TIMEOUT') return c.json({ error: code }, 503);
      if (code === 'IMAGE_DIMENSIONS_MISMATCH') return c.json({ error: code }, 422);
      return c.json({ error: 'IMAGE_COMPARISON_FAILED' }, 500);
    }
  });
  app.get('/v1/projects/:projectId/image-assets/:imageId', c => {
    try {
      const result = assets.get(c.req.param('projectId'), c.req.param('imageId'));
      if (!result) return c.json({ error: 'PROJECT_IMAGE_NOT_FOUND' }, 404);
      c.header('content-type', 'image/png'); c.header('x-content-type-options', 'nosniff');
      return c.body(new Uint8Array(result.bytes));
    } catch { return c.json({ error: 'PROJECT_IMAGE_CORRUPT' }, 500); }
  });
  app.delete('/v1/projects/:projectId/image-assets/:imageId', c => {
    if (new URL(c.req.url).search) return c.json({ error: 'PROJECT_IMAGE_INVALID' }, 400);
    return assets.delete(c.req.param('projectId'), c.req.param('imageId')) ? c.body(null, 204) : c.json({ error: 'PROJECT_IMAGE_NOT_FOUND' }, 404);
  });
  return app;
}
