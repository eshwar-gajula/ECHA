import { Type } from 'typebox';
import { Value } from 'typebox/value';
import type { LocalImageTransformOptions } from './local-image-transform.js';

const strict = { additionalProperties: false };
const dimension = Type.Integer({ minimum: 1, maximum: 4096 });
const imageBase64 = Type.String({ minLength: 4, maxLength: 11_184_812, pattern: '^[A-Za-z0-9+/]+={0,2}$' });
export const imageCompareInput = Type.Object({ first: imageBase64, second: imageBase64, difference: Type.Optional(Type.Boolean()) }, strict);
export const imageCompareResponse = Type.Object({ width: dimension, height: dimension, pixels: Type.Integer({ minimum: 1, maximum: 12_000_000 }),
  changedPixels: Type.Integer({ minimum: 0, maximum: 12_000_000 }), changedFraction: Type.Number({ minimum: 0, maximum: 1 }),
  meanAbsoluteChannelDifference: Type.Number({ minimum: 0, maximum: 255 }), maxChannelDifference: Type.Integer({ minimum: 0, maximum: 255 }),
  differenceData: Type.Optional(Type.String({ maxLength: 11_184_834, pattern: '^data:image/png;base64,' })) }, strict);
const dimensionQuery = Type.String({ pattern: '^[1-9][0-9]{0,4}$' });
export const imageTransformQuery = Type.Object({ format: Type.Union([Type.Literal('png'), Type.Literal('jpeg')]),
  width: Type.Optional(dimensionQuery), height: Type.Optional(dimensionQuery), quality: Type.Optional(dimensionQuery) }, strict);
/** Parse canonical query fields and enforce the same dimensions and quality rules as the local worker. */
export function parseImageTransformQuery(query: URLSearchParams): LocalImageTransformOptions {
  const keys = [...query.keys()];
  if (new Set(keys).size !== keys.length) throw new Error('IMAGE_OPTIONS_INVALID');
  const input = Object.fromEntries(query);
  if (!Value.Check(imageTransformQuery, input)) throw new Error('IMAGE_OPTIONS_INVALID');
  const width = input.width === undefined ? undefined : Number(input.width);
  const height = input.height === undefined ? undefined : Number(input.height);
  const quality = input.quality === undefined ? undefined : Number(input.quality);
  if ((width === undefined) !== (height === undefined) || (width !== undefined && height !== undefined &&
      (width > 4096 || height > 4096 || width * height > 12_000_000)) ||
      (quality !== undefined && (input.format !== 'jpeg' || quality > 100))) throw new Error('IMAGE_OPTIONS_INVALID');
  return { format: input.format as 'png' | 'jpeg', width, height, quality };
}
const error = (description: string) => ({ description, content: { 'application/json': { schema: Type.Object({ error: Type.String() }, strict) } } });
const errors = { 400: error('Invalid image or options'), 401: error('Authentication required'), 404: error('Project not found'),
  408: error('Request cancelled'), 413: error('Image exceeds limits'), 415: error('Unsupported media type'),
  422: error('Image dimensions differ'), 500: error('Image processing failed'), 503: error('Image worker unavailable or busy') };
const params = [{ name: 'projectId', in: 'path', required: true, schema: Type.String() }];
export const imageProcessingOpenApiPaths = {
  '/v1/projects/{projectId}/images/compare': { parameters: params, post: { operationId: 'compareLocalImages',
    description: 'Compares two bounded PNG or JPEG images at identical coordinates. Optional difference data is returned without persistence.',
    requestBody: { required: true, content: { 'application/json': { schema: imageCompareInput } } },
    responses: { 200: { description: 'Pixel comparison metrics', content: { 'application/json': { schema: imageCompareResponse } } }, ...errors } } },
  '/v1/projects/{projectId}/images/transform': { parameters: params, post: { operationId: 'transformLocalImage',
    description: 'Re-encodes a bounded PNG or JPEG locally. Width and height must be supplied together. Quality is JPEG-only.',
    parameters: [{ name: 'format', in: 'query', required: true, schema: Type.Union([Type.Literal('png'), Type.Literal('jpeg')]) },
      ...['width', 'height', 'quality'].map(name => ({ name, in: 'query', required: false, schema: dimensionQuery }))],
    requestBody: { required: true, content: { 'image/png': { schema: { type: 'string', format: 'binary' } },
      'image/jpeg': { schema: { type: 'string', format: 'binary' } } } },
    responses: { 200: { description: 'Re-encoded image', headers: { 'x-image-width': { schema: dimension }, 'x-image-height': { schema: dimension } },
      content: { 'image/png': { schema: { type: 'string', format: 'binary' } }, 'image/jpeg': { schema: { type: 'string', format: 'binary' } } } }, ...errors } } }
};
