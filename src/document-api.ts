import { Elysia, t } from 'elysia';
import { Value } from 'typebox/value';
import { documentParseResponseSchema } from './document-api-contracts.js';
import { DocumentIntelligenceError, parseDocument } from './documents.js';
import { isDocumentParseInput, MAX_DOCUMENT_BASE64_LENGTH } from './api-schemas.js';
import type { Store } from './storage.js';

export const MAX_DOCUMENT_BYTES = 2_000_000;
export const MAX_DOCUMENT_REQUEST_BYTES = 2_800_000;
const MAX_BASE64_LENGTH = MAX_DOCUMENT_BASE64_LENGTH;
const canonicalBase64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const parseParams = t.Object({ projectId: t.String({ minLength: 1, maxLength: 128 }) });

function decodeDocumentContent(encoded: string): Uint8Array | undefined {
  if (encoded.length > MAX_BASE64_LENGTH || !canonicalBase64.test(encoded)) return undefined;
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded) return undefined;
  return bytes;
}

export function createDocumentParserApi(store: Store) {
  return new Elysia()
    .onError(({ code, set }) => {
      if (code === 'VALIDATION' || code === 'PARSE') {
        set.status = 400;
        return { error: 'INVALID_DOCUMENT_REQUEST' };
      }
      set.status = 500;
      return { error: 'DOCUMENT_PARSE_FAILED' };
    })
    .post('/v1/projects/:projectId/documents/parse', async ({ body, params, request, set }) => {
      if (!isDocumentParseInput(body)) {
        set.status = 400;
        return { error: 'INVALID_DOCUMENT_REQUEST' };
      }
      if (!store.getProject(params.projectId)) {
        set.status = 404;
        return { error: 'PROJECT_NOT_FOUND' };
      }
      const bytes = decodeDocumentContent(body.contentBase64);
      if (!bytes) {
        set.status = 400;
        return { error: 'DOCUMENT_MALFORMED' };
      }
      try {
        const document = await parseDocument({ name: body.name, bytes }, {
          maxBytes: MAX_DOCUMENT_BYTES,
          maxChunks: 512,
          maxStructuredNodes: 50_000,
          maxDepth: 64,
          maxRows: 50_000,
          maxColumns: 2_000
        }, request.signal);
        if (!Value.Check(documentParseResponseSchema, { document })) {
          set.status = 500;
          return { error: 'DOCUMENT_PARSE_FAILED' };
        }
        return { document };
      } catch (error) {
        if (!(error instanceof DocumentIntelligenceError)) {
          set.status = 500;
          return { error: 'DOCUMENT_PARSE_FAILED' };
        }
        set.status = error.code === 'DOCUMENT_LIMIT_EXCEEDED' ? 413 :
          error.code === 'DOCUMENT_OCR_UNAVAILABLE' ? 422 :
          error.code === 'DOCUMENT_FORMAT_UNSUPPORTED' ? 415 : 400;
        return { error: error.code };
      }
    }, { body: t.Unknown(), params: parseParams });
}
