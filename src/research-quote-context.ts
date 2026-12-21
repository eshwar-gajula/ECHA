import { createHash } from 'node:crypto';
import type { CitationReference } from './chat-citations.js';

export type QuoteContextAssessment = {
  kind: 'complete-lines' | 'partial-lines' | 'ambiguous' | 'not-found' | 'source-unavailable';
  /** Original line ranges for at most eight matching occurrences. */
  matches: Array<{ startLine: number; endLine: number; completeLines: boolean }>;
  additionalMatches: boolean;
};

const word = /[\p{L}\p{N}\p{M}_]/u;
const normalize = (text: string) => text.normalize('NFC').replace(/\s+/gu, ' ').trim();

/** Locate quoted text in a hash-bound citation range. A partial line may omit
 * negation, conditions or attribution, so reviewers must inspect its context. */
export function assessResearchQuoteContext(text: string | undefined, citation: CitationReference, rawQuote: string): QuoteContextAssessment {
  const empty = (kind: QuoteContextAssessment['kind']): QuoteContextAssessment => ({ kind, matches: [], additionalMatches: false });
  if (!citation || !/^[A-Za-z0-9_-]{1,64}$/u.test(citation.sourceId) || !/^[a-f0-9]{64}$/u.test(citation.sha256) ||
      !Number.isSafeInteger(citation.startLine) || !Number.isSafeInteger(citation.endLine) || citation.startLine < 1 ||
      citation.endLine < citation.startLine || citation.endLine - citation.startLine >= 200 ||
      typeof rawQuote !== 'string' || rawQuote.length > 4000 || normalize(rawQuote).length < 8) throw new Error('INVALID_RESEARCH_QUOTE_CONTEXT');
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > 800_000 ||
      createHash('sha256').update(text, 'utf8').digest('hex') !== citation.sha256) return empty('source-unavailable');
  const lines = text.split(/\r\n|[\r\n]/u);
  if (citation.endLine > lines.length) return empty('source-unavailable');
  const quote = normalize(rawQuote), quoteChars = Array.from(quote);
  const startsWord = word.test(quoteChars[0] ?? ''), endsWord = word.test(quoteChars.at(-1) ?? '');
  const matches: QuoteContextAssessment['matches'] = [];
  let paragraph: Array<{ number: number; text: string }> = [], additionalMatches = false;
  function inspect() {
    if (!paragraph.length) return;
    const combined = paragraph.map(line => line.text).join(' ');
    const offsets: Array<{ number: number; start: number; end: number }> = [];
    let offset = 0;
    for (const line of paragraph) { offsets.push({ number: line.number, start: offset, end: offset + line.text.length }); offset += line.text.length + 1; }
    for (let index = combined.indexOf(quote); index >= 0; index = combined.indexOf(quote, index + 1)) {
      const end = index + quote.length;
      const before = Array.from(combined.slice(Math.max(0, index - 2), index)).at(-1) ?? '';
      const after = Array.from(combined.slice(end, end + 2))[0] ?? '';
      if ((startsWord && word.test(before)) || (endsWord && word.test(after))) continue;
      if (matches.length === 8) { additionalMatches = true; break; }
      const first = offsets.find(line => line.end > index), last = offsets.find(line => line.end >= end);
      if (first && last) matches.push({ startLine: first.number, endLine: last.number,
        completeLines: first.start === index && last.end === end });
    }
    paragraph = [];
  }
  for (let i = citation.startLine - 1; i < citation.endLine; i++) {
    const line = normalize(lines[i]!);
    if (line) paragraph.push({ number: i + 1, text: line });
    else inspect();
  }
  inspect();
  const kind = matches.length > 1 ? 'ambiguous' : matches.length === 0 ? 'not-found' :
    matches[0]!.completeLines ? 'complete-lines' : 'partial-lines';
  return { kind, matches, additionalMatches };
}
