import { rankResearchPassage, type ResearchPassageRank } from './research-passage-ranking.js';

/** Select complete original lines that fit the chat citation budget. Oversized
 * lines cannot be faithfully cited within that budget and are excluded. */
export function selectResearchPassageWindow(lines: readonly string[], terms: readonly string[], maxCharacters = 3000):
  { score: ResearchPassageRank; startLine: number; endLine: number } | null {
  if (!Number.isSafeInteger(maxCharacters) || maxCharacters < 1 || maxCharacters > 12_000 || lines.length > 200_001) return null;
  const eligible = lines.map(line => line.length <= maxCharacters ? line : '');
  const score = rankResearchPassage(eligible, terms);
  if (!score) return null;
  const center = score.lineIndex;
  let first = center, last = center, size = eligible[center]!.length;
  // Alternate sides to keep nearby qualifiers and matching terms visible.
  // Stop at oversized lines, preserving a contiguous and citable range.
  let left = true, right = true;
  for (let distance = 1; distance < 40 && last - first + 1 < 40 && (left || right); distance++) {
    for (const side of ['left', 'right'] as const) {
      if ((side === 'left' ? !left : !right) || last - first + 1 >= 40) continue;
      const index = side === 'left' ? center - distance : center + distance;
      const line = eligible[index];
      if (line === undefined || lines[index]!.length > maxCharacters || size + 1 + line.length > maxCharacters) {
        if (side === 'left') left = false; else right = false;
        continue;
      }
      size += 1 + line.length;
      if (side === 'left') first = index; else last = index;
    }
  }
  // Rank only evidence actually included in the returned range. A match on
  // the other side of an oversized line must not inflate this window's score.
  const includedScore = rankResearchPassage(eligible.slice(first, last + 1), terms);
  if (!includedScore) return null;
  return { score: { ...includedScore, lineIndex: includedScore.lineIndex + first }, startLine: first + 1, endLine: last + 1 };
}
