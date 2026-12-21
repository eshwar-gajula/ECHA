import { createHash } from 'node:crypto';
import { auditResearchCitationQuotes, type CitationClaim, type CitationSupport } from './research-citation-support.js';
import { validateResearchUrl } from './remote-research-source.js';
import { completeResearchReviewContext, hasUnsafeResearchText, researchReviewContext, type ResearchReviewContext } from './research-review-context.js';
import { validSnapshotPublication, type SnapshotPublicationBasis } from './research-publication-migration.js';
import { hasOpposingResearchStatement } from './research-claim-polarity.js';
import { researchReportSourceGroups, researchSourceGroupLabel, type ResearchSourceGroup } from './research-report-provenance.js';

type SourceProvenance = { fetchedAt: string | null; modifiedAt: string | null; publishedAt: string | null; publicationBasis: SnapshotPublicationBasis };

export type ReportSource = { sourceId: string; sha256: string; title: string; url: string; text: string } & Partial<SourceProvenance>;
export type ReportEntry = CitationClaim & { review?: { key: string; decision: 'accept' | 'reject' } };
export type ResearchReport = { mode: 'draft' | 'final'; ready: boolean; claimConflicts?: Array<{ firstIndex: number; secondIndex: number }>; sourceGroups?: ResearchSourceGroup[]; entries: Array<{
  claim: string; quote: string; citation: CitationClaim['citation']; status: CitationSupport['status'];
  claimEvidence: CitationSupport['claimEvidence']; reviewKey: string; review: 'accepted' | 'rejected' | 'pending';
  quoteContext?: CitationSupport['quoteContext'];
  sourceContext?: ResearchReviewContext | null;
}>; sources: Array<{ sourceId: string; sha256: string; title: string; url: string } & Partial<SourceProvenance>>; markdown: string };

export function researchSourceProvenance(source: ReportSource): SourceProvenance {
  const fetchedAt = source.fetchedAt ?? null, modifiedAt = source.modifiedAt ?? null;
  const publishedAt = source.publishedAt ?? null, publicationBasis = source.publicationBasis ?? 'unknown';
  if ((fetchedAt !== null && !Number.isFinite(Date.parse(fetchedAt))) ||
      (modifiedAt !== null && !Number.isFinite(Date.parse(modifiedAt))) ||
      !validSnapshotPublication(publishedAt, publicationBasis, fetchedAt ?? '')) throw new Error('INVALID_RESEARCH_REPORT');
  return { fetchedAt: fetchedAt ? new Date(fetchedAt).toISOString() : null,
    modifiedAt: modifiedAt ? new Date(modifiedAt).toISOString() : null, publishedAt, publicationBasis };
}

// Keep all caller-supplied prose literal in the generated Markdown document.
function markdownText(value: string): string {
  return value.replace(/&/gu, '&amp;').replace(/[\r\n]+/gu, ' ').replace(/[\\`*_{}\[\]()<>#+.!|~]/gu, '\\$&');
}

// Angle-bracket Markdown destinations allow parentheses in a validated URL.
function markdownUrl(value: string): string {
  return validateResearchUrl(value).href.replace(/&/gu, '&amp;');
}

/** Review keys bind a decision to the project, exact claim, quote and source range.
 * They identify content for explicit reviewer acknowledgment, not reviewer identity. */
export function researchReportReviewKey(projectId: string, entry: CitationClaim, source?: ReportSource): string {
  const { sourceId, sha256, startLine, endLine } = entry.citation;
  return createHash('sha256').update(JSON.stringify(['echa-report-review-v3', projectId, entry.claim, entry.quote,
    sourceId, sha256, startLine, endLine, source ? [source.title, source.url, researchSourceProvenance(source)] : null])).digest('hex');
}

/** Build a bounded report exclusively from authorized saved source snapshots.
 * Final output requires literal quote verification and an explicit matching review
 * for every entry. Review acknowledges the claim and does not establish truth. */
export async function buildResearchReport(projectId: string, input: readonly ReportEntry[], mode: 'draft' | 'final',
  read: (sourceId: string, signal?: AbortSignal) => Promise<ReportSource | undefined>, signal?: AbortSignal): Promise<ResearchReport> {
  if (typeof projectId !== 'string' || !projectId || projectId.length > 128 || !Array.isArray(input) ||
      input.length < 1 || input.length > 20 || !['draft', 'final'].includes(mode)) throw new Error('INVALID_RESEARCH_REPORT');
  if (input.some(entry => !entry || typeof entry.claim !== 'string' || typeof entry.quote !== 'string' ||
      hasUnsafeResearchText(entry.claim) || hasUnsafeResearchText(entry.quote))) throw new Error('INVALID_RESEARCH_REPORT');
  const snapshots = new Map<string, ReportSource | undefined>();
  const audit = await auditResearchCitationQuotes(input, async (sourceId, abort) => {
    if (!snapshots.has(sourceId)) {
      const source = await read(sourceId, abort);
      if (source && (source.sourceId !== sourceId || typeof source.title !== 'string' || source.title.length > 200 || hasUnsafeResearchText(source.title) ||
          typeof source.url !== 'string' || source.url.length > 2048)) throw new Error('INVALID_RESEARCH_REPORT');
      if (source) {
        try { validateResearchUrl(source.url); } catch { throw new Error('INVALID_RESEARCH_REPORT'); }
        if (/[<>\s]/u.test(source.url)) throw new Error('INVALID_RESEARCH_REPORT');
        researchSourceProvenance(source);
      }
      snapshots.set(sourceId, source);
    }
    return snapshots.get(sourceId)?.text;
  }, signal);
  const entries = input.map((entry, index) => {
    const source = snapshots.get(entry.citation.sourceId);
    const key = researchReportReviewKey(projectId, entry, source);
    if (entry.review && (typeof entry.review.key !== 'string' || !/^[a-f0-9]{64}$/u.test(entry.review.key) ||
        !['accept', 'reject'].includes(entry.review.decision))) throw new Error('INVALID_RESEARCH_REPORT');
    const review = entry.review?.key === key ? entry.review.decision === 'accept' ? 'accepted' as const : 'rejected' as const : 'pending' as const;
    const sourceContext = audit[index]!.status === 'supported-quote' && source && source.sha256 === entry.citation.sha256
      ? researchReviewContext(source.text, entry.citation.sha256, entry.citation.startLine, entry.citation.endLine) : null;
    return { claim: entry.claim, quote: entry.quote, citation: { ...entry.citation }, status: audit[index]!.status,
      claimEvidence: audit[index]!.claimEvidence, quoteContext: audit[index]!.quoteContext, reviewKey: key, review, sourceContext };
  });
  // Compare the submitted claims themselves after checking their source versions.
  // Opposing claims require explicit attribution or qualification before publication.
  const claimConflicts: NonNullable<ResearchReport['claimConflicts']> = [];
  for (let firstIndex = 0; firstIndex < entries.length; firstIndex++) {
    if (entries[firstIndex]!.status !== 'supported-quote') continue;
    for (let secondIndex = firstIndex + 1; secondIndex < entries.length; secondIndex++) {
      if (entries[secondIndex]!.status === 'supported-quote' &&
          hasOpposingResearchStatement(entries[firstIndex]!.claim, entries[secondIndex]!.claim)) {
        claimConflicts.push({ firstIndex, secondIndex });
      }
    }
  }
  // A repeated quote has no unique attribution within the selected range.
  // Require the reviewer to narrow the citation before publishing it.
  const ready = claimConflicts.length === 0 && entries.every(entry => entry.status === 'supported-quote' &&
    (entry.quoteContext?.kind === 'complete-lines' || entry.quoteContext?.kind === 'partial-lines') &&
    !entry.quoteContext.additionalMatches && entry.claimEvidence !== 'contradicted-statement' && entry.review === 'accepted' &&
    completeResearchReviewContext(entry.sourceContext));
  if (mode === 'final' && !ready) throw new Error('RESEARCH_REPORT_REVIEW_REQUIRED');
  if (mode === 'final') {
    // Re-read every source after review. A source may have been removed while
    // another entry was being audited. Never finalize from the draft cache.
    for (const [id, previous] of snapshots) {
      signal?.throwIfAborted();
      const current = await read(id, signal);
      signal?.throwIfAborted();
      if (!current || !previous || current.sourceId !== id || current.sha256 !== previous.sha256 ||
          current.url !== previous.url || current.title !== previous.title ||
          JSON.stringify(researchSourceProvenance(current)) !== JSON.stringify(researchSourceProvenance(previous)) ||
          createHash('sha256').update(current.text, 'utf8').digest('hex') !== previous.sha256) {
        throw new Error('RESEARCH_REPORT_REVIEW_REQUIRED');
      }
    }
  }
  const sources: ResearchReport['sources'] = [];
  for (const entry of entries) {
    if (entry.status !== 'supported-quote' || sources.some(source => source.sourceId === entry.citation.sourceId && source.sha256 === entry.citation.sha256)) continue;
    const source = snapshots.get(entry.citation.sourceId);
    if (source && source.sha256 === entry.citation.sha256) {
      const { sourceId, sha256, title, url } = source;
      sources.push({ sourceId, sha256, title, url, ...researchSourceProvenance(source) });
    } else throw new Error('INVALID_RESEARCH_REPORT');
  }
  const sections = entries.map((entry, index) => {
    const sourceIndex = sources.findIndex(source => source.sourceId === entry.citation.sourceId && source.sha256 === entry.citation.sha256);
    const ref = sourceIndex < 0 ? 'Source unavailable' :
      `[Source ${sourceIndex + 1}, lines ${entry.citation.startLine}–${entry.citation.endLine}](<${markdownUrl(sources[sourceIndex]!.url)}>)`;
    const evidence = entry.claimEvidence === 'verbatim-statement' ? 'Claim matches a complete source line' :
      entry.claimEvidence === 'contradicted-statement' ? 'Claim and cited source line have opposing explicit statements' :
      entry.claimEvidence === 'review-required' ? 'Claim requires interpretation or paraphrase review' : 'Claim evidence is unverified';
    const context = entry.quoteContext?.kind === 'partial-lines' ? 'Quotation is a partial source line; surrounding wording may change its meaning.' :
      entry.quoteContext?.kind === 'ambiguous' ? 'Quotation occurs multiple times in the cited range; inspect the intended occurrence.' : '';
    return `### ${index + 1}. ${markdownText(entry.claim)}\n\n> ${markdownText(entry.quote)}\n\n${ref}\n\n${evidence} · Quotation ${entry.status} · Review ${entry.review}${context ? `\n\n${context}` : ''}`;
  });
  const references = sources.map((source, index) => `${index + 1}. [${markdownText(source.title)}](<${markdownUrl(source.url)}>) · SHA-256 ${source.sha256}` +
    ` · Published ${source.publishedAt ? `${source.publishedAt} (${source.publicationBasis})` : 'unknown'} · Retrieved ${source.fetchedAt ?? 'unknown'}` +
    (source.modifiedAt ? ` · Modified ${source.modifiedAt}` : ''));
  const conflictWarnings = claimConflicts.map(({ firstIndex, secondIndex }) =>
    `Claims ${firstIndex + 1} and ${secondIndex + 1} have opposing explicit statements. Revise or attribute the claims before finalizing.`);
  const sourceGroups = researchReportSourceGroups(sources);
  const provenanceWarnings = sourceGroups.map(group =>
    `Sources ${group.sourceIndexes.map(index => index + 1).join(', ')} ${researchSourceGroupLabel(group)}.`);
  const markdown = ['# Research report', mode === 'draft' ? 'Draft. Claims require explicit review.' : 'Reviewed quotations. Factual accuracy remains subject to review.',
    ...conflictWarnings, ...provenanceWarnings,
    ...sections, '## Sources', ...references].join('\n\n') + '\n';
  return { mode, ready, claimConflicts, sourceGroups, entries, sources, markdown };
}
