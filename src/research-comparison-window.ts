import { researchPassageTerms } from './research-passage-ranking.js';
import { selectResearchPassageWindow } from './research-passage-window.js';
import { researchQueryCandidates } from './research-retrieval.js';

export function researchComparisonTerms(focus: string): string[] {
  if (typeof focus !== 'string' || focus.length > 300 || /[\x00-\x1f\x7f-\x9f]/u.test(focus)) throw new Error('INVALID_RESEARCH_FOCUS');
  const terms = researchPassageTerms(researchQueryCandidates(focus)[0] ?? '');
  if (!terms.length) throw new Error('INVALID_RESEARCH_FOCUS');
  return terms;
}

/** Select a complete, citable range from a verified snapshot for a focused comparison.
 * No match is reported when the matching source line cannot fit the evidence budget. */
export function researchComparisonWindow(text: string, focus: string) {
  if (typeof text !== 'string' || text.length > 200_000) throw new Error('INVALID_RESEARCH_FOCUS');
  const terms = researchComparisonTerms(focus);
  const lines = text.split(/\r\n|[\r\n]/u);
  const window = selectResearchPassageWindow(lines, terms, 12_000);
  if (!window) return { startLine: null, endLine: null, content: '', lineCount: lines.length, matchedTerms: 0 };
  const { startLine, endLine, score } = window;
  return { startLine, endLine, content: lines.slice(startLine - 1, endLine).join('\n'), lineCount: lines.length,
    matchedTerms: score.coverage };
}
