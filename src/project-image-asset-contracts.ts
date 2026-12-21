import { Type } from 'typebox';

export const projectImageAssetIdSchema = Type.String({ pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' });
export const projectImageAssetSchema = Type.Object({ id: projectImageAssetIdSchema, projectId: projectImageAssetIdSchema,
  title: Type.String({ minLength: 1, maxLength: 100 }), width: Type.Integer({ minimum: 1, maximum: 4096 }),
  height: Type.Integer({ minimum: 1, maximum: 4096 }), byteLength: Type.Integer({ minimum: 1, maximum: 8 * 1024 * 1024 }),
  sha256: Type.String({ pattern: '^[a-f0-9]{64}$' }), createdAt: Type.String() }, { additionalProperties: false });
