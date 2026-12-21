import { validateResearchUrl } from './remote-research-source.js';
import { normalizeResearchQuantity } from './research-quantity.js';
import { researchSourceOrigin } from './research-source-origin.js';

export type EvidenceSource = {
  sourceId: string;
  sha256: string;
  location: { kind: 'project-file' } | { kind: 'https'; url: string };
  /** Dates are supplied by the source adapter, with their provenance preserved. */
  publishedAt?: string | null;
  publicationBasis?: 'publisher-metadata' | 'search-index' | 'unknown';
  modifiedAt?: string | null;
  fetchedAt?: string | null;
  passage: string;
  /** First original source line in the verified passage, defaulting to line 1. */
  startLine?: number;
};
export type EvidenceAssessment = {
  sourceId: string; sha256: string; origin: string | null;
  publication: { date: string | null; basis: 'publisher-metadata' | 'search-index' | 'unknown' };
  modifiedAt: string | null; fetchedAt: string | null;
  observations: string[];
};
export type EvidenceDisagreement = {
  subject: string; unit: string; statements: Array<{ sourceId: string; value: string;
    support: { sourceId: string; sha256: string; startLine: number; endLine: number; quote: string } }>;
};
export type EvidenceQualityReport = {
  sources: EvidenceAssessment[];
  disagreements: EvidenceDisagreement[];
  sharedOrigins: string[][];
};

function dateOrNull(value: string | null | undefined, now: number): string | null {
  if (!value || value.length > 64 || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z)?$/u.test(value)) return null;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp) || timestamp > now || timestamp < Date.UTC(1900, 0, 1)) return null;
  const normalized = new Date(timestamp).toISOString();
  // Date.parse normalizes impossible dates such as February 31.
  return normalized.slice(0, 10) === value.slice(0, 10) ? normalized : null;
}

/** Transparent heuristics for reviewing evidence. No source receives a truth score. */
export function assessResearchEvidence(input: readonly EvidenceSource[], now = Date.now()): EvidenceQualityReport {
  if (!Number.isFinite(now) || input.length > 20) throw new Error('INVALID_RESEARCH_EVIDENCE');
  const seen = new Set<string>();
  const origins = new Map<string, string[]>();
  const contentVersions = new Map<string, EvidenceAssessment[]>();
  const claims = new Map<string, EvidenceDisagreement>();
  const sources: EvidenceAssessment[] = [];
  for (const source of input) {
    if (!source || !/^[A-Za-z0-9_-]{1,64}$/u.test(source.sourceId) || !/^[a-f0-9]{64}$/u.test(source.sha256) ||
        typeof source.passage !== 'string' || source.passage.length > 12_000 || seen.has(source.sourceId) ||
        (source.startLine !== undefined && (!Number.isSafeInteger(source.startLine) || source.startLine < 1 || source.startLine > 2_147_483_447))) {
      throw new Error('INVALID_RESEARCH_EVIDENCE');
    }
    seen.add(source.sourceId);
    let origin: string | null = null;
    if (source.location.kind === 'https') {
      try { origin = validateResearchUrl(source.location.url).origin; }
      catch { throw new Error('INVALID_RESEARCH_EVIDENCE'); }
      // Preserve the exact recorded origin in the assessment. Group the
      // conventional www alias with its host for diversity review only.
      const reviewOrigin = researchSourceOrigin(source.location.url);
      const group = origins.get(reviewOrigin) ?? [];
      group.push(source.sourceId); origins.set(reviewOrigin, group);
    } else if (source.location.kind !== 'project-file') throw new Error('INVALID_RESEARCH_EVIDENCE');
    const date = dateOrNull(source.publishedAt, now);
    const basis = date && (source.publicationBasis === 'publisher-metadata' || source.publicationBasis === 'search-index')
      ? source.publicationBasis : 'unknown';
    const observations = [
      source.location.kind === 'project-file' ? 'Project file; external publisher identity has not been established.'
        : 'HTTPS origin recorded; publisher identity and accuracy have not been independently verified.',
      basis === 'publisher-metadata' ? 'Publication date reported by publisher metadata.' :
        basis === 'search-index' ? 'Publication date reported by search index; verify against publisher.' :
          'Publication date is unknown.'
    ];
    const modifiedAt = dateOrNull(source.modifiedAt, now), fetchedAt = dateOrNull(source.fetchedAt, now);
    if (modifiedAt) observations.push('Modification time is available and does not establish publication date.');
    const assessment: EvidenceAssessment = { sourceId: source.sourceId, sha256: source.sha256, origin,
      publication: { date: basis === 'unknown' ? null : date, basis }, modifiedAt, fetchedAt, observations };
    sources.push(assessment);
    const versions = contentVersions.get(source.sha256) ?? [];
    versions.push(assessment); contentVersions.set(source.sha256, versions);

    // Compare only explicit, identically worded numeric statements in short lines.
    // Different values may reflect differing dates or conditions, so flag for review.
    for (const [index, line] of source.passage.split(/\r\n|[\r\n]/u).slice(0, 100).entries()) {
      if (line.length > 180) continue;
      const match = /^\s*([\p{L}][\p{L}\p{N} -]{2,70}?)\s*(?:\s+(is|was|equals)\s+|\s*[:=]\s*)(-?\d{1,9}(?:\.\d{1,6})?)\s*(%|milliseconds?|ms|seconds?|s|percent|bytes?|GiB|MiB|KiB|GB|MB|KB|USD)?\s*[.!]?\s*$/iu.exec(line);
      if (!match) continue;
      const subject = match[1]!.trim().toLocaleLowerCase('en-US').replace(/\s+/gu, ' ');
      // Conditional statements and historical measurements are not directly
      // comparable with an unconditional present measurement.
      if (/^(?:if|when|unless|assuming|suppose|formerly|previously)\b/u.test(subject)) continue;
      const tense = match[2]?.toLowerCase() === 'was' ? 'past' : 'present';
      const quantity = normalizeResearchQuantity(match[3]!, match[4] ?? '');
      if (!quantity) continue;
      const { unit, value } = quantity;
      const key = JSON.stringify([subject, unit, tense]);
      const entry = claims.get(key) ?? { subject, unit, statements: [] };
      if (!entry.statements.some(s => s.sourceId === source.sourceId && s.value === value)) {
        const startLine = (source.startLine ?? 1) + index;
        entry.statements.push({ sourceId: source.sourceId, value, support: { sourceId: source.sourceId,
          sha256: source.sha256, startLine, endLine: startLine, quote: line.trim() } });
      }
      claims.set(key, entry);
    }
  }
  const disagreements = [...claims.values()].filter(claim => new Set(claim.statements.map(s => s.sourceId)).size > 1 &&
    new Set(claim.statements.map(s => s.value)).size > 1).slice(0, 20);
  // Identical saved bytes are a stronger duplication cue than a matching sentence.
  // Hash equality says nothing about which publisher originated the text.
  for (const versions of contentVersions.values()) {
    if (versions.length < 2) continue;
    for (const source of versions) source.observations.push(
      'Identical saved content hash also appears in source ' + versions.filter(other => other !== source).map(other => other.sourceId).join(', ') +
      '. These snapshots do not establish independent confirmation.');
  }
  return { sources, disagreements, sharedOrigins: [...origins.values()].filter(group => group.length > 1) };
}
