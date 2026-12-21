import { Type, type Static } from 'typebox';

export const MAX_PROJECT_ARTIFACT_BYTES = 256_000;
export const projectArtifactIdSchema = Type.String({ pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' });
export const projectArtifactMetadataSchema = Type.Object({
  id: projectArtifactIdSchema,
  projectId: projectArtifactIdSchema,
  conversationId: Type.Union([projectArtifactIdSchema, Type.Null()]),
  sourceMessageId: Type.Union([projectArtifactIdSchema, Type.Null()]),
  name: Type.String({ minLength: 1, maxLength: 80, pattern: '^echa-(?:response|chart|diagram|document)-[0-9a-f]{8}\\.md$' }),
  format: Type.Literal('markdown'),
  mediaType: Type.Literal('text/markdown'),
  byteLength: Type.Integer({ minimum: 1, maximum: MAX_PROJECT_ARTIFACT_BYTES }),
  sha256: Type.String({ pattern: '^[0-9a-f]{64}$' }),
  version: Type.Integer({ minimum: 1, maximum: 1_000_000 }),
  createdAt: Type.String({ minLength: 20, maxLength: 40 }),
  updatedAt: Type.String({ minLength: 20, maxLength: 40 })
}, { additionalProperties: false });

export const projectArtifactSchema = Type.Object({
  id: projectArtifactIdSchema,
  projectId: projectArtifactIdSchema,
  conversationId: Type.Union([projectArtifactIdSchema, Type.Null()]),
  sourceMessageId: Type.Union([projectArtifactIdSchema, Type.Null()]),
  name: Type.String({ minLength: 1, maxLength: 80, pattern: '^echa-(?:response|chart|diagram|document)-[0-9a-f]{8}\\.md$' }),
  format: Type.Literal('markdown'),
  mediaType: Type.Literal('text/markdown'),
  byteLength: Type.Integer({ minimum: 1, maximum: MAX_PROJECT_ARTIFACT_BYTES }),
  sha256: Type.String({ pattern: '^[0-9a-f]{64}$' }),
  version: Type.Integer({ minimum: 1, maximum: 1_000_000 }),
  createdAt: Type.String({ minLength: 20, maxLength: 40 }),
  updatedAt: Type.String({ minLength: 20, maxLength: 40 }),
  content: Type.String({ minLength: 1, maxLength: MAX_PROJECT_ARTIFACT_BYTES })
}, { additionalProperties: false });

export const projectArtifactListItemSchema = projectArtifactMetadataSchema;
export const projectArtifactListResponseSchema = Type.Object({
  artifacts: Type.Array(projectArtifactListItemSchema, { maxItems: 100 }),
  truncated: Type.Boolean()
}, { additionalProperties: false });
export const projectArtifactResponseSchema = Type.Object({ artifact: projectArtifactSchema }, { additionalProperties: false });
export const projectArtifactVersionMetadataSchema = Type.Object({
  version: Type.Integer({ minimum: 1, maximum: 1_000_000 }),
  byteLength: Type.Integer({ minimum: 1, maximum: MAX_PROJECT_ARTIFACT_BYTES }),
  sha256: Type.String({ pattern: '^[0-9a-f]{64}$' }),
  createdAt: Type.String({ minLength: 20, maxLength: 40 })
}, { additionalProperties: false });
export const projectArtifactVersionsResponseSchema = Type.Object({
  versions: Type.Array(projectArtifactVersionMetadataSchema, { maxItems: 100 }),
  truncated: Type.Boolean()
}, { additionalProperties: false });
export const projectArtifactVersionResponseSchema = projectArtifactResponseSchema;
export const saveProjectArtifactVersionSchema = Type.Object({
  content: Type.String({ minLength: 1, maxLength: MAX_PROJECT_ARTIFACT_BYTES }),
  expectedVersion: Type.Integer({ minimum: 1, maximum: 1_000_000 }),
  expectedSha256: Type.String({ pattern: '^[0-9a-f]{64}$' })
}, { additionalProperties: false });
export const projectArtifactSaveResponseSchema = Type.Object({
  artifact: projectArtifactSchema,
  created: Type.Boolean(),
  replayed: Type.Boolean()
}, { additionalProperties: false });
export const createProjectArtifactFromMessageSchema = Type.Object({
  conversationId: projectArtifactIdSchema,
  messageId: projectArtifactIdSchema
}, { additionalProperties: false });

export type ProjectArtifact = Static<typeof projectArtifactSchema>;
export type ProjectArtifactListItem = Static<typeof projectArtifactListItemSchema>;
export type ProjectArtifactListResponse = Static<typeof projectArtifactListResponseSchema>;
export type ProjectArtifactVersionMetadata = Static<typeof projectArtifactVersionMetadataSchema>;
export type ProjectArtifactVersionsResponse = Static<typeof projectArtifactVersionsResponseSchema>;
export type ProjectArtifactSaveResponse = Static<typeof projectArtifactSaveResponseSchema>;

export function encodeProjectArtifactContent(content: string): Uint8Array | undefined {
  if (typeof content !== 'string' || !content.trim() || content.includes('\0')) return undefined;
  const bytes = Buffer.from(content, 'utf8');
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_PROJECT_ARTIFACT_BYTES || bytes.toString('utf8') !== content) return undefined;
  return bytes;
}

export function decodeProjectArtifactContent(bytes: Uint8Array): string {
  // Artifact content is hash-bound. Preserve a leading BOM as a character so
  // encoding the returned content reproduces the stored bytes exactly.
  const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  if (!content.trim() || content.includes('\0') || Buffer.byteLength(content, 'utf8') > MAX_PROJECT_ARTIFACT_BYTES) {
    throw new Error('PROJECT_ARTIFACT_CONTENT_CORRUPT');
  }
  return content;
}
