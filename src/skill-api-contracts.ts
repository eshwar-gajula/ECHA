import { Type } from 'typebox';

const strict = { additionalProperties: false };
const hash = Type.String({ pattern: '^[a-f0-9]{64}$' });
const name = Type.String({ minLength: 1, maxLength: 64, pattern: '^[a-z0-9][a-z0-9-]{0,63}$' });
const content = Type.String({ minLength: 1, maxLength: 65_536 });
export const skillCatalogRequestSchema = Type.Object({ workspaceRoot: Type.Optional(Type.String({ minLength: 1, maxLength: 4096, pattern: '^[^\\u0000]+$' })) }, strict);
export const skillSaveSchema = Type.Object({ expectedSha256: hash, expectedWorkspaceFingerprint: hash, content }, strict);
export const skillCreateSchema = Type.Object({ content, expectedWorkspaceFingerprint: hash }, strict);
export const skillCatalogResponseSchema = Type.Object({ skills: Type.Array(Type.Object({ name: Type.String(), version: Type.String(),
  scope: Type.Union([Type.Literal('project'), Type.Literal('user'), Type.Literal('plugin')]), sourceId: Type.String(), editable: Type.Boolean() }, strict), { maxItems: 12_288 }) }, strict);
export const skillSourceResponseSchema = Type.Object({ name, content, sha256: hash, workspaceRoot: Type.String(), workspaceFingerprint: hash }, strict);
export const skillWorkspaceResponseSchema = Type.Object({ workspaceRoot: Type.String(), fingerprint: hash }, strict);
export const skillWriteResponseSchema = Type.Object({ name, sha256: hash }, strict);
