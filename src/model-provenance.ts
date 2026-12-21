import type { Model } from './models.js';
import { containsLikelySecretContent } from './workspace-policy.js';

export type ModelProvenance = { providerId: string; model: string; kind: 'local' | 'cloud-gateway' };

/** Only identifiers from the selected catalog route may be exposed. */
export function modelProvenance(model: Pick<Model, 'id' | 'providerId' | 'kind'>): ModelProvenance | undefined {
  const safe = (value: string, max: number) => value.length > 0 && value.length <= max && /^[A-Za-z0-9][A-Za-z0-9_.:/-]*$/u.test(value) &&
    !value.includes('://') && !/^[A-Za-z]:\//u.test(value) && !containsLikelySecretContent(value);
  if (!safe(model.id, 256) || !safe(model.providerId, 128) || !['local', 'cloud-gateway'].includes(model.kind)) return undefined;
  return { providerId: model.providerId, model: model.id, kind: model.kind };
}
