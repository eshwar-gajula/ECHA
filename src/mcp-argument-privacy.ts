import { isJsonObject } from './json-schema.js';
import { isSensitiveCredentialField } from './secret-redaction.js';
import { containsLikelySecretContent } from './workspace-policy.js';

/** Copy bounded JSON arguments before dispatch and reject credential disclosures.
 * MCP servers are external trust boundaries, including locally launched servers.
 * This detects known credential formats and named credential fields, not arbitrary secrets.
 */
export function privateMcpArguments(input: unknown): Record<string, unknown> {
  let nodes = 0, bytes = 0;
  const ancestors = new Set<object>();
  const invalid = (): never => { throw new Error('MCP_ARGUMENTS_INVALID'); };
  const checkText = (text: string) => {
    if (text.length > 32_768) return invalid();
    bytes += Buffer.byteLength(text, 'utf8');
    if (bytes > 32_768) return invalid();
    if (containsLikelySecretContent(text)) throw new Error('MCP_CREDENTIAL_DISCLOSURE_DENIED');
  };
  const copy = (value: unknown, depth: number): unknown => {
    if (++nodes > 2048 || depth > 16) return invalid();
    if (typeof value === 'string') { checkText(value); return value; }
    if (value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return value;
    if (!value || typeof value !== 'object' || ancestors.has(value)) return invalid();
    ancestors.add(value);
    try {
      if (Array.isArray(value)) {
        if (value.length > 256) return invalid();
        const result: unknown[] = [];
        for (let i = 0; i < value.length; i++) {
          const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
          if (!descriptor || !('value' in descriptor)) return invalid();
          result.push(copy(descriptor.value, depth + 1));
        }
        return result;
      }
      if (!isJsonObject(value)) return invalid();
      const keys = Object.keys(value);
      if (keys.length > 128) return invalid();
      const entries: Array<[string, unknown]> = [];
      for (const key of keys) {
        checkText(key);
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor || !('value' in descriptor)) return invalid();
        if (isSensitiveCredentialField(key) && descriptor.value !== null && descriptor.value !== '') {
          throw new Error('MCP_CREDENTIAL_DISCLOSURE_DENIED');
        }
        entries.push([key, copy(descriptor.value, depth + 1)]);
      }
      return Object.fromEntries(entries);
    } finally { ancestors.delete(value); }
  };
  if (!isJsonObject(input)) return invalid();
  return copy(input, 0) as Record<string, unknown>;
}
