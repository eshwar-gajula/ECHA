import { createHash } from 'node:crypto';

export type ResearchReviewContext = { lines: Array<{ number: number; text: string; truncated: boolean }>; omittedLines: boolean };
/** A reviewer must see the entire bounded citation range and its immediate
 * surroundings before the report can be accepted. */
export function completeResearchReviewContext(context: ResearchReviewContext | null | undefined): boolean {
  return !!context && !context.omittedLines && context.lines.length > 0 && context.lines.every(line => !line.truncated);
}
const MAX_LINE_CHARACTERS = 250;
// Directional controls can reorder visible words in review and exported reports.
// Replace them in excerpts and require a fresh review of a safe source.
const unsafeReviewCharacters = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u206f]/gu;

export function hasUnsafeResearchText(value: string): boolean {
  return value.replace(unsafeReviewCharacters, '') !== value;
}

/** Return a bounded excerpt only for the exact saved source version. Line
 * numbers refer to the original snapshot, including blank lines. */
export function researchReviewContext(text: string, sha256: string, startLine: number, endLine: number): ResearchReviewContext | null {
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > 800_000 ||
      !/^[a-f0-9]{64}$/u.test(sha256) || createHash('sha256').update(text, 'utf8').digest('hex') !== sha256 ||
      !Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine) || startLine < 1 ||
      endLine < startLine || endLine - startLine >= 200) return null;
  const lines = text.split(/\r\n|[\r\n]/u);
  if (endLine > lines.length) return null;
  const first = Math.max(1, startLine - 2), last = Math.min(lines.length, endLine + 2);
  const numbers = Array.from({ length: last - first + 1 }, (_, index) => first + index);
  const omittedLines = numbers.length > 8;
  const selected = omittedLines ? [...numbers.slice(0, 4), ...numbers.slice(-4)] : numbers;
  return { omittedLines, lines: selected.map(number => {
    const original = lines[number - 1]!;
    // Invisible control and direction-changing characters must not alter
    // the visual interpretation of the verified source excerpt.
    const text = original.slice(0, MAX_LINE_CHARACTERS).replace(/[\ud800-\udbff]$/u, '')
      .replace(unsafeReviewCharacters, '�');
    return { number, text, truncated: original.length > MAX_LINE_CHARACTERS || text !== original };
  }) };
}
