import { Type } from 'typebox';
import { Value } from 'typebox/value';

export const MAX_TERMINAL_OBJECT_IDS = 32;
const objectId = Type.String({ pattern: '^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$', minLength: 40, maxLength: 64 });
export const terminalObjectInputSchema = Type.Union([
  Type.Object({ objectId }, { additionalProperties: false }),
  Type.Object({ objectIds: Type.Array(objectId, { minItems: 1, maxItems: MAX_TERMINAL_OBJECT_IDS }) }, { additionalProperties: false })
]);

/** Admit only complete Git object names. Validate the whole batch before writing any input. */
export function terminalObjectIds(body: unknown): string[] | undefined {
  if (!Value.Check(terminalObjectInputSchema, body)) return undefined;
  const ids = 'objectId' in body ? [body.objectId] : body.objectIds;
  // Keep the protocol independent of regular-expression end-anchor behavior.
  if (ids.some(id => (id.length !== 40 && id.length !== 64) || /[^a-fA-F0-9]/u.test(id))) return undefined;
  return ids;
}
