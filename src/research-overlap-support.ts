import { passageCorroboration, type ResearchPassage } from './research-publication-evidence.js';

export type OverlapPassage = ResearchPassage & { startLine: number };
export type OverlapSupport = { sourceId: string; sha256: string; startLine: number; endLine: number; quote: string };
export type PassageOverlap = { kind: 'repeated-sentence'; supports: [OverlapSupport, OverlapSupport] };

/** Locate exact repeated sentences on original lines. Cross-host overlap can result from syndication. */
export function researchOverlapSupport(passages: readonly OverlapPassage[]): PassageOverlap[] {
  if (passages.length > 20) throw new Error('RESEARCH_EVIDENCE_LIMIT');
  if (new Set(passages.map(p => p.sourceId)).size !== passages.length) throw new Error('INVALID_RESEARCH_PASSAGES');
  const candidates = passageCorroboration(passages);
  const indexed = passages.map(p => {
    if (!/^[A-Za-z0-9_-]{1,64}$/u.test(p.sourceId) || !/^[a-f0-9]{64}$/u.test(p.sha256) ||
      !Number.isSafeInteger(p.startLine) || p.startLine < 1 || p.startLine > 2_147_483_447) throw new Error('INVALID_RESEARCH_PASSAGES');
    const sentences = new Map<string, OverlapSupport>();
    // Keep the same 4,000-character boundary as passageCorroboration.
    const prefix = p.excerpt.slice(0, 4000);
    const completePrefix = p.excerpt.length > prefix.length ? prefix.slice(0, Math.max(0, prefix.lastIndexOf('\n') + 1)) : prefix;
    const lines = completePrefix.split(/\r\n|[\r\n]/u).slice(0, 200);
    for (const [index, line] of lines.entries()) {
      for (const sentence of line.split(/(?<=[.!?])\s+/u)) {
        const quote = sentence.trim(), key = quote.normalize('NFC').replace(/\s+/gu, ' ');
        if (key.length < 40 || key.length > 500 || key.split(' ').length < 8) continue;
        if (!sentences.has(key)) sentences.set(key, { sourceId: p.sourceId, sha256: p.sha256,
          startLine: p.startLine + index, endLine: p.startLine + index, quote });
      }
    }
    return sentences;
  });
  const results: PassageOverlap[] = [];
  for (let i = 0; i < passages.length; i++) for (let j = i + 1; j < passages.length; j++) {
    if (!candidates[i]!.matchingSourceIds.includes(passages[j]!.sourceId)) continue;
    for (const [key, first] of indexed[i]!) {
      const second = indexed[j]!.get(key);
      if (second) { results.push({ kind: 'repeated-sentence', supports: [first, second] }); break; }
    }
    if (results.length >= 20) return results;
  }
  return results;
}
