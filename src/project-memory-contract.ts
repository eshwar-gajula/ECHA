import { Type } from 'typebox';

const text = Type.String();
const nullableText = Type.Union([text, Type.Null()]);
const revision = Type.Integer({ minimum: 0, maximum: 2_147_483_647 });
const object = { additionalProperties: false };

export const projectMemorySchema = Type.Object({
  id: text, projectId: text, content: text, source: text,
  memoryType: Type.Union(['note', 'preference', 'project', 'decision', 'fact'].map(value => Type.Literal(value))),
  confidence: Type.Number(), sourceMessageId: nullableText, supersedesId: nullableText, expiresAt: nullableText,
  createdAt: text, updatedAt: text, revision, correctedAt: nullableText
}, object);
