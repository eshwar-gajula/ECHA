import { Type } from 'typebox';
import { documentParseSchema } from './api-schemas.js';

const strict = { additionalProperties: false };
const positive = Type.Integer({ minimum: 1 });
const text = Type.String();
export const documentReferenceSchema = Type.Union([
  Type.Object({ kind: Type.Literal('line'), line: positive }, strict),
  Type.Object({ kind: Type.Literal('section'), title: text, line: positive }, strict),
  Type.Object({ kind: Type.Literal('json-pointer'), pointer: text }, strict),
  Type.Object({ kind: Type.Literal('cell'), row: positive, column: positive, address: text,
    header: Type.Optional(text), sheet: Type.Optional(text), table: Type.Optional(positive) }, strict),
  Type.Object({ kind: Type.Literal('page'), page: positive }, strict),
  Type.Object({ kind: Type.Literal('image'), image: positive }, strict),
  Type.Object({ kind: Type.Literal('paragraph'), paragraph: positive }, strict),
  Type.Object({ kind: Type.Literal('slide'), slide: positive }, strict),
  Type.Object({ kind: Type.Literal('xml-path'), path: text }, strict)
]);
export const parsedDocumentSchema = Type.Object({ name: Type.String({ minLength: 1, maxLength: 255 }),
  format: Type.Union(['text', 'markdown', 'code', 'html', 'json', 'xml', 'csv', 'tsv', 'pdf', 'docx', 'xlsx', 'pptx', 'image'].map(format => Type.Literal(format))),
  byteLength: Type.Integer({ minimum: 0, maximum: 2_000_000 }),
  chunks: Type.Array(Type.Object({ index: Type.Integer({ minimum: 0 }), text: Type.String({ maxLength: 4000 }),
    references: Type.Array(documentReferenceSchema) }, strict), { maxItems: 512 }) }, strict);
export const documentParseResponseSchema = Type.Object({ document: parsedDocumentSchema }, strict);
const error = (description: string) => ({ description, content: { 'application/json': { schema: Type.Object({ error: text }, strict) } } });
export const documentOpenApiPaths = {
  '/v1/projects/{projectId}/documents/parse': {
    parameters: [{ name: 'projectId', in: 'path', required: true, schema: Type.String({ minLength: 1, maxLength: 128 }) }],
    post: { operationId: 'parseProjectDocument', description: 'Extracts bounded local text and source references from a base64 document. The decoded limit is 2 MB and at most 512 chunks are returned. Image OCR requires the local OCR runtime. Document content is not executed.',
      requestBody: { required: true, content: { 'application/json': { schema: documentParseSchema } } },
      responses: { 200: { description: 'Parsed document with source references', content: { 'application/json': { schema: documentParseResponseSchema } } },
        400: error('Invalid request, filename or malformed document'), 401: error('Authentication required'), 404: error('Project not found'),
        413: error('Request or document exceeds a processing limit'), 415: error('Unsupported format'),
        422: error('Local OCR unavailable'), 500: error('Document parsing failed') } }
  }
};
