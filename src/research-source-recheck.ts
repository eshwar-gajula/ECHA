import { Type } from 'typebox';
import { ingestRemoteResearchSource, type RemoteResearchDependencies } from './remote-research-source.js';
import type { RemoteResearchStore } from './remote-research-store.js';
import type { Store } from './storage.js';

export type ResearchMetadataChange = 'title' | 'publication' | 'modified';

export const researchSourceRecheckInput = Type.Object({
  sha256: Type.String({ pattern: '^[a-f0-9]{64}$' }),
  consent: Type.Literal(true)
}, { additionalProperties: false });

/** Re-fetch a saved URL only with explicit consent. The original immutable
 * snapshot remains available for citations. New content requires a separate save. */
export async function recheckResearchSource(store: Store, sources: RemoteResearchStore, projectId: string,
  sourceId: string, sha256: string, consent: boolean, signal?: AbortSignal,
  ingest: typeof ingestRemoteResearchSource = ingestRemoteResearchSource) {
  if (consent !== true) throw new Error('RESEARCH_CONSENT_REQUIRED');
  const policy = store.getProjectPrivacyPolicy(projectId);
  if (!policy) throw new Error('PROJECT_NOT_FOUND');
  if (policy.privacy !== 'cloud-assisted') throw new Error('RESEARCH_PRIVACY_DENIED');
  const saved = sources.readReportSource(projectId, sourceId);
  if (!saved || saved.sha256 !== sha256) throw new Error('RESEARCH_SOURCE_STALE');
  const dependencies: RemoteResearchDependencies = { projectPrivacy: id => store.getProjectPrivacyPolicy(id)?.privacy };
  signal?.throwIfAborted();
  const current = await ingest(projectId, saved.url, true, dependencies, signal);
  signal?.throwIfAborted();
  const after = store.getProjectPrivacyPolicy(projectId);
  if (!after || after.privacy !== 'cloud-assisted' || after.revision !== policy.revision) throw new Error('RESEARCH_PRIVACY_DENIED');
  const retained = sources.readReportSource(projectId, sourceId);
  if (!retained || retained.sha256 !== sha256 || retained.url !== saved.url || current.url !== saved.url)
    throw new Error('RESEARCH_SOURCE_STALE');
  // Fetch timestamps always change on recheck. Compare publisher and HTTP
  // metadata separately from extracted text so provenance changes stay visible.
  const metadataChanges: ResearchMetadataChange[] = [];
  if (current.title !== retained.title) metadataChanges.push('title');
  if (current.publishedAt !== retained.publishedAt || (current.publicationBasis ?? 'unknown') !== retained.publicationBasis)
    metadataChanges.push('publication');
  if (current.modifiedAt !== retained.modifiedAt) metadataChanges.push('modified');
  return { sourceId, sha256, status: current.sha256 === sha256 ? 'unchanged' as const : 'changed' as const,
    observedSha256: current.sha256, checkedAt: current.fetchedAt, metadataChanges };
}
