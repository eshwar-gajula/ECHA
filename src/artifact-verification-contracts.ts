import { Type } from 'typebox';

const object = { additionalProperties: false };
const hash = Type.String({ pattern: '^[a-f0-9]{64}$' });
const bytes = Type.Integer({ minimum: 1, maximum: 256_000 });
export const artifactVerificationSchema = Type.Object({
  id: Type.String({ minLength: 36, maxLength: 36 }), projectId: Type.String({ minLength: 36, maxLength: 36 }),
  artifactId: Type.String({ minLength: 36, maxLength: 36 }), version: Type.Integer({ minimum: 1, maximum: 1_000_000 }),
  checkedAt: Type.String({ minLength: 20, maxLength: 40 }), method: Type.Literal('sha256-metadata-v1'),
  outcome: Type.Union([Type.Literal('passed'), Type.Literal('failed')]), expectedSha256: hash,
  actualSha256: Type.Union([hash, Type.Null()]), expectedBytes: bytes, actualBytes: Type.Union([Type.Integer({ minimum: 0, maximum: 256_000 }), Type.Null()]),
  checks: Type.Object({ content: Type.Boolean(), encoding: Type.Boolean(), ancestry: Type.Boolean(), current: Type.Boolean() }, object)
}, object);
export const artifactVerificationResponseSchema = Type.Object({ verification: artifactVerificationSchema }, object);
