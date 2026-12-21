/** Rank saved passages by exact Unicode token coverage in nearby lines.
 * A match is a retrieval cue, not evidence that the passage answers the question. */
export type ResearchPassageRank = { lineIndex: number; coverage: number; lineCoverage: number; span: number };

const tokens = (text: string) => text.normalize('NFC').toLocaleLowerCase('und').match(/[\p{L}\p{N}\p{M}_]+/gu) ?? [];

export function researchPassageTerms(query: string): string[] {
  return [...new Set(tokens(query.slice(0, 1000)).filter(term => term.length >= 3 && term.length <= 64))].slice(0, 16);
}

/** Inspect at most five consecutive lines per candidate, retaining the original
 * line index for hash-bound preview. Lines without matches consume no window work. */
export function rankResearchPassage(lines: readonly string[], terms: readonly string[]): ResearchPassageRank | null {
  if (!terms.length || terms.length > 16 || lines.length > 200_001) return null;
  const wanted = new Set(terms), hits = new Map<number, Set<string>>();
  for (const [index, line] of lines.entries()) {
    const matched = new Set(tokens(line).filter(token => wanted.has(token)));
    if (matched.size) hits.set(index, matched);
  }
  let best: ResearchPassageRank | null = null;
  for (const [lineIndex, direct] of hits) {
    const covered = new Set(direct);
    let first = lineIndex, last = lineIndex;
    for (let i = Math.max(0, lineIndex - 2); i <= Math.min(lines.length - 1, lineIndex + 2); i++) {
      const matched = hits.get(i);
      if (matched) { for (const term of matched) covered.add(term); first = Math.min(first, i); last = Math.max(last, i); }
    }
    const candidate = { lineIndex, coverage: covered.size, lineCoverage: direct.size, span: last - first };
    if (!best || compareResearchPassageRanks(candidate, best) < 0) best = candidate;
  }
  return best;
}

/** Negative means a ranks before b. Preserve original order for equal scores. */
export function compareResearchPassageRanks(a: ResearchPassageRank, b: ResearchPassageRank): number {
  return b.coverage - a.coverage || b.lineCoverage - a.lineCoverage || a.span - b.span;
}
