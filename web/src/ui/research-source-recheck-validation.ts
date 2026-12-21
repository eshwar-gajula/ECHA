import type { RemoteResearchSource, ResearchSourceRecheck } from '../api';

/** A recheck belongs to one immutable saved version. Never display a mismatched response. */
export function isCurrentResearchSourceRecheck(value: unknown, source: Pick<RemoteResearchSource, 'sourceId' | 'sha256'>): value is ResearchSourceRecheck {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const result = value as Record<string, unknown>;
  if (result.sourceId !== source.sourceId || result.sha256 !== source.sha256 ||
      typeof result.observedSha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(result.observedSha256) ||
      (result.status !== 'unchanged' && result.status !== 'changed') ||
      (result.status === 'unchanged') !== (result.observedSha256 === source.sha256) ||
      typeof result.checkedAt !== 'string' || !Number.isFinite(Date.parse(result.checkedAt)) ||
      !Array.isArray(result.metadataChanges) || result.metadataChanges.length > 3 ||
      result.metadataChanges.some(change => !['title', 'publication', 'modified'].includes(change)) ||
      new Set(result.metadataChanges).size !== result.metadataChanges.length) return false;
  return true;
}
