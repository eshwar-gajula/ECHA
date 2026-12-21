import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';
import { isSupportedStructuredOutputSchema } from './json-schema.js';
import { projectMemorySchema } from './project-memory-contract.js';
export { projectMemorySchema } from './project-memory-contract.js';

export const memorySettingsSchema = Type.Object({
  autoCaptureEnabled: Type.Boolean(),
  retentionDays: Type.Union([Type.Literal(30), Type.Literal(90), Type.Literal(365)])
}, { additionalProperties: false });
export const memorySettingsResponseSchema = Type.Object({ settings: memorySettingsSchema }, { additionalProperties: false });
const memoryCount = Type.Integer({ minimum: 0 });
export const memoryPipelineResponseSchema = Type.Object({ status: Type.Object({ queued: memoryCount, processing: memoryCount,
  completed: memoryCount, skipped: memoryCount, failed: memoryCount }, { additionalProperties: false }) }, { additionalProperties: false });
const memoryText = Type.String({ minLength: 1, maxLength: 4000 });
export const memoryCreateSchema = Type.Object({ content: memoryText }, { additionalProperties: false });
export const memoryListResponseSchema = Type.Object({ memories: Type.Array(projectMemorySchema, { maxItems: 50 }),
  total: Type.Integer({ minimum: 0, description: 'All active memories in the project, independent of the query and page limit.' }) }, { additionalProperties: false });
export const memoryRetrievalResponseSchema = Type.Object({ memories: Type.Array(projectMemorySchema, { maxItems: 8 }) }, { additionalProperties: false });
export const memoryDeletedResponseSchema = Type.Object({ deleted: Type.Literal(true) }, { additionalProperties: false });
export const semanticMemoryStatusSchema = Type.Object({
  state: Type.Union(['missing', 'ready', 'stale'].map(value => Type.Literal(value))), configured: Type.Boolean(), memories: memoryCount,
  model: Type.Optional(Type.String()), dimensions: Type.Optional(Type.Integer({ minimum: 1 }))
}, { additionalProperties: false });
export const semanticMemoryStatusResponseSchema = Type.Object({ status: semanticMemoryStatusSchema }, { additionalProperties: false });
export const memoryCorrectionSchema = Type.Object({
  revision: Type.Integer({ minimum: 1, maximum: 2147483647 }),
  content: memoryText
}, { additionalProperties: false });
export const knowledgeSyncSchema = Type.Object({
  workspaceRoot: Type.String({ minLength: 1, maxLength: 4096 })
}, { additionalProperties: false });
export const MAX_DOCUMENT_BASE64_LENGTH = 2_666_668;
export const documentParseSchema = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 255 }),
  contentBase64: Type.String({ maxLength: MAX_DOCUMENT_BASE64_LENGTH })
}, { additionalProperties: false });
export const chatResponseFormatSchema = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 64, pattern: '^[A-Za-z][A-Za-z0-9_-]*$' }),
  schema: Type.Record(Type.String(), Type.Unknown())
}, { additionalProperties: false });

export type MemorySettingsInput = Static<typeof memorySettingsSchema>;
export type KnowledgeSyncInput = Static<typeof knowledgeSyncSchema>;
export type DocumentParseInput = Static<typeof documentParseSchema>;
export type ChatResponseFormatInput = Static<typeof chatResponseFormatSchema>;

export function isMemorySettingsInput(value: unknown): value is MemorySettingsInput {
  return Value.Check(memorySettingsSchema, value);
}

export function isMemoryCreateInput(value: unknown): value is Static<typeof memoryCreateSchema> {
  return Value.Check(memoryCreateSchema, value) && value.content.trim().length > 0 &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(value.content);
}

export function isKnowledgeSyncInput(value: unknown): value is KnowledgeSyncInput {
  return Value.Check(knowledgeSyncSchema, value);
}

export function isDocumentParseInput(value: unknown): value is DocumentParseInput {
  return Value.Check(documentParseSchema, value);
}

export function isChatResponseFormatInput(value: unknown): value is ChatResponseFormatInput {
  return Value.Check(chatResponseFormatSchema, value) && isSupportedStructuredOutputSchema(value.schema);
}
