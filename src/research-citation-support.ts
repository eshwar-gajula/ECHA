import type { CitationReference } from './chat-citations.js';
import { assessResearchQuoteContext, type QuoteContextAssessment } from './research-quote-context.js';
import { hasOpposingResearchStatement } from './research-claim-polarity.js';

export type CitationClaim = { claim: string; quote: string; citation: CitationReference };
export type ClaimEvidence = 'verbatim-statement' | 'contradicted-statement' | 'review-required' | 'unverified';
export type CitationSupport = { claim: string; citation: CitationReference; status: 'supported-quote' | 'unsupported-quote' | 'source-unavailable';
  claimEvidence: ClaimEvidence; quoteContext: QuoteContextAssessment };

function normalizeText(value: string): string {
  // Compatibility normalization changes meaningful source notation, such as 10⁶ to 106.
  // Canonical normalization still permits equivalent composed and decomposed accents.
  return value.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

/** Only a complete source line can qualify. Preserve negation and question punctuation. */
function statementText(value: string): string {
  return normalizeText(value).replace(/\.$/u, '');
}

/**
 * Audits literal quoted evidence against a current, project-scoped full source snapshot.
 * The caller supplies only source text already authorized for the active project. An exact
 * quote proves attribution to that version; it does not establish the claim's truth.
 */
export async function auditResearchCitationQuotes(claims: readonly CitationClaim[],
  read: (sourceId: string, signal?: AbortSignal) => Promise<string | undefined>, signal?: AbortSignal): Promise<CitationSupport[]> {
  if (!Array.isArray(claims) || claims.length > 20) throw new Error('INVALID_RESEARCH_CITATION_AUDIT');
  const result: CitationSupport[] = [];
  for (const item of claims) {
    signal?.throwIfAborted();
    const citation = item?.citation;
    if (!item || typeof item.claim !== 'string' || !item.claim.trim() || item.claim.length > 2_000 ||
        typeof item.quote !== 'string' || item.quote.length < 8 || item.quote.length > 4_000 ||
        !citation || typeof citation.sourceId !== 'string' || typeof citation.sha256 !== 'string' ||
        !/^[A-Za-z0-9_-]{1,64}$/u.test(citation.sourceId) || !/^[a-f0-9]{64}$/u.test(citation.sha256) ||
        !Number.isSafeInteger(citation.startLine) || !Number.isSafeInteger(citation.endLine) || citation.startLine < 1 ||
        citation.endLine < citation.startLine || citation.endLine - citation.startLine >= 200) throw new Error('INVALID_RESEARCH_CITATION_AUDIT');
    const quote = normalizeText(item.quote);
    if (quote.length < 8) throw new Error('INVALID_RESEARCH_CITATION_AUDIT');
    const text = await read(citation.sourceId, signal);
    signal?.throwIfAborted();
    const quoteContext = assessResearchQuoteContext(text, citation, item.quote);
    if (quoteContext.kind === 'source-unavailable') {
      result.push({ claim: item.claim, citation, status: 'source-unavailable', claimEvidence: 'unverified', quoteContext });
      continue;
    }
    const lines = text!.split(/\r\n|[\r\n]/u);
    const citedLines = lines.slice(citation.startLine - 1, citation.endLine);
    const found = quoteContext.kind !== 'not-found';
    const claim = statementText(item.claim);
    const verbatim = quoteContext.kind === 'complete-lines' && !quoteContext.additionalMatches && claim.length >= 8 && !/[?!]/u.test(claim) && claim === statementText(quote) &&
      citedLines.some(line => statementText(line) === claim);
    // A unique quotation may omit the negation in its original line. Compare the
    // complete line before allowing a reviewer to finalize the claim.
    // An ambiguous quotation may occur in both an assertion and a denial.
    // A single occurrence is necessary before attributing its polarity.
    const match = (quoteContext.kind === 'complete-lines' || quoteContext.kind === 'partial-lines') && !quoteContext.additionalMatches
      ? quoteContext.matches[0] : undefined;
    const opposed = !!match && match.startLine === match.endLine &&
      hasOpposingResearchStatement(item.claim, lines[match.startLine - 1]!);
    result.push({ claim: item.claim, citation, status: found ? 'supported-quote' : 'unsupported-quote',
      claimEvidence: !found ? 'unverified' : opposed ? 'contradicted-statement' : verbatim ? 'verbatim-statement' : 'review-required', quoteContext });
  }
  return result;
}
