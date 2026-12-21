/** Schema 64 adds optional publisher declarations to immutable remote source snapshots.
 * Existing snapshots remain unknown; no dates are inferred from modification or fetch time. */
export const RESEARCH_PUBLICATION_MIGRATION = `
  ALTER TABLE remote_research_sources ADD COLUMN published_at TEXT;
  ALTER TABLE remote_research_sources ADD COLUMN publication_basis TEXT NOT NULL DEFAULT 'unknown'
    CHECK(publication_basis IN ('unknown','publisher-meta','article-jsonld'))
    CHECK((publication_basis='unknown' AND published_at IS NULL) OR
          (publication_basis<>'unknown' AND published_at IS NOT NULL));
  PRAGMA user_version=64;
`;

export type SnapshotPublicationBasis = 'unknown' | 'publisher-meta' | 'article-jsonld';
export function validSnapshotPublication(date: string | null, basis: SnapshotPublicationBasis, fetchedAt: string): boolean {
  if (basis === 'unknown') return date === null;
  if (basis !== 'publisher-meta' && basis !== 'article-jsonld') return false;
  if (!date || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(date)) return false;
  const parsed = Date.parse(date), fetched = Date.parse(fetchedAt);
  return Number.isFinite(parsed) && Number.isFinite(fetched) && parsed >= Date.UTC(1990, 0, 1) &&
    parsed <= fetched && new Date(parsed).toISOString() === date;
}
