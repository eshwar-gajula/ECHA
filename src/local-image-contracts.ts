import { Type } from 'typebox';

const strict = { additionalProperties: false };
const dimension = Type.Integer({ minimum: 256, maximum: 1024, multipleOf: 8 });
const prompt = Type.String({ minLength: 1, maxLength: 2000,
  pattern: '^(?=[\\s\\S]*\\S)[^\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f]+$' });
const seed = Type.Optional(Type.Integer({ minimum: 0, maximum: 2147483647 }));
export const localImageGenerationInputSchema = Type.Object({ prompt, width: dimension, height: dimension,
  steps: Type.Integer({ minimum: 1, maximum: 50 }), seed }, strict);
export const localImageEditOptionsSchema = Type.Object({ prompt, width: dimension, height: dimension,
  steps: Type.Integer({ minimum: 1, maximum: 50 }), denoising: Type.Number({ minimum: 0, maximum: 1 }), seed }, strict);
export const localImageStatusSchema = Type.Object({ configured: Type.Boolean() }, strict);
export const localImageErrorSchema = Type.Object({ error: Type.String() }, strict);

const parameter = { name: 'projectId', in: 'path', required: true, schema: Type.String({ minLength: 1, maxLength: 128 }) };
const error = (description: string) => ({ description, content: { 'application/json': { schema: localImageErrorSchema } } });
const errors = { 400: error('Invalid input'), 401: error('Authentication required'), 404: error('Project not found'),
  408: error('Request cancelled'), 409: error('Generator busy'), 413: error('Request exceeds size limit'),
  502: error('Invalid provider response'), 503: error('Local provider unavailable'), 504: error('Provider timed out') };
const statusResponse = { description: 'Local provider configuration status', content: { 'application/json': { schema: localImageStatusSchema } } };
const pngResponse = { description: 'Generated or edited PNG. Dimensions are returned in response headers.',
  headers: { 'x-image-width': { schema: Type.Integer({ minimum: 256, maximum: 1024 }) },
    'x-image-height': { schema: Type.Integer({ minimum: 256, maximum: 1024 }) } },
  content: { 'image/png': { schema: { type: 'string', format: 'binary' } } } };

/** Merge these paths into the authenticated gateway OpenAPI document. */
export const localImageOpenApiPaths = {
  '/v1/projects/{projectId}/images/generation/status': { parameters: [parameter], get: {
    operationId: 'getLocalImageGenerationStatus', responses: { 200: statusResponse, 400: errors[400], 401: errors[401], 404: errors[404] } } },
  '/v1/projects/{projectId}/images/generate': { parameters: [parameter], post: {
    operationId: 'generateLocalImage', description: 'The JSON request is limited to 16 KiB.', requestBody: { required: true, content: { 'application/json': { schema: localImageGenerationInputSchema } } },
    responses: { 200: pngResponse, ...errors } } },
  '/v1/projects/{projectId}/images/edit/status': { parameters: [parameter], get: {
    operationId: 'getLocalImageEditStatus', responses: { 200: statusResponse, 400: errors[400], 401: errors[401], 404: errors[404] } } },
  '/v1/projects/{projectId}/images/edit': { parameters: [parameter], post: {
    operationId: 'editLocalImage', description: 'Multipart upload with one source image and one JSON-encoded options field. The source is limited to 8 MiB and must match its PNG or JPEG signature. The options field is limited to 12,000 UTF-8 bytes.',
    requestBody: { required: true, content: { 'multipart/form-data': { schema: Type.Object({
      source: Type.String({ format: 'binary', description: 'PNG or JPEG source image' }),
      options: Type.String({ description: 'JSON-encoded image edit options', contentMediaType: 'application/json', contentSchema: localImageEditOptionsSchema })
    }, strict), encoding: { source: { contentType: 'image/png, image/jpeg' }, options: { contentType: 'text/plain' } } } } },
    responses: { 200: pngResponse, ...errors } } }
};
