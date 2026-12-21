export type ModelProvenance = { providerId: string; model: string; kind: 'local' | 'cloud-gateway' };

/** Metadata is display-only. Reject URLs, control characters and oversized identifiers. */
export function safeModelProvenance(value: unknown): ModelProvenance | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { providerId, model, kind } = value as Record<string, unknown>;
  const valid = (id: unknown, max: number): id is string => typeof id === 'string' && id.length <= max &&
    /^[A-Za-z0-9][A-Za-z0-9_.:/-]*$/u.test(id) && !id.includes('://') && !/^[A-Za-z]:\//u.test(id);
  return valid(providerId, 128) && valid(model, 256) && (kind === 'local' || kind === 'cloud-gateway')
    ? { providerId, model, kind } : null;
}
