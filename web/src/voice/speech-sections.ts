/** Match the local synthesizer's short chunk size for responsive playback. */
export const LOCAL_SPEECH_REVIEW_SECTION_CHARACTERS = 360;

/** Split plain speech text into ordered, bounded sections for explicit reading. */
export function speechSections(text: string, limit: number): string[] {
  if (!Number.isSafeInteger(limit) || limit < 2 || limit > 6_000) throw new Error('INVALID_SPEECH_SECTION_LIMIT');
  if (typeof text !== 'string' || text.length > 256_000) throw new Error('SPEECH_TEXT_TOO_LONG');
  const sections: string[] = [];
  let remaining = text.trim();
  while (remaining.length > limit) {
    let end = limit;
    // Avoid splitting a UTF-16 surrogate pair at the hard boundary.
    const last = remaining.charCodeAt(end - 1), next = remaining.charCodeAt(end);
    if (last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) end--;
    const candidate = remaining.slice(0, end);
    const paragraph = candidate.lastIndexOf('\n\n');
    const sentences = [...candidate.matchAll(/[.!?](?=\s)/gu)];
    const sentence = sentences.at(-1)?.index ?? -1;
    const whitespace = candidate.search(/\s+\S*$/u);
    // Prefer a natural boundary in the latter half of the section.
    const boundary = paragraph >= end / 2 ? paragraph + 2 : sentence >= end / 2 ? sentence + 1
      : whitespace >= end / 2 ? whitespace : end;
    const part = remaining.slice(0, boundary).trim();
    if (part) sections.push(part);
    remaining = remaining.slice(boundary).trimStart();
  }
  if (remaining) sections.push(remaining);
  return sections;
}
