export type ResearchPassage = {
  sourceId: string;
  sha256: string;
  startLine: number;
  /** Verified excerpt beginning at startLine, with original line breaks preserved. */
  content: string;
};
export type SupportingPassage = {
  sourceId: string; sha256: string; startLine: number; endLine: number; quote: string;
};
export type PassageStatement = {
  subject: string; predicate: string; polarity: 'affirmed' | 'negated'; support: SupportingPassage;
};
export type PassageComparison = {
  subject: string; predicate: string; kind: 'potential-disagreement'; statements: PassageStatement[];
};

/**
 * Compare explicit, single-line copular statements with identical subjects and
 * predicates. The caller must verify each excerpt against its source hash.
 * This is a review aid and makes no claim about which statement is correct.
 */
export function compareResearchPassages(passages: readonly ResearchPassage[]): PassageComparison[] {
  if (passages.length > 20) throw new Error('INVALID_RESEARCH_PASSAGES');
  const seen = new Set<string>();
  const groups = new Map<string, PassageStatement[]>();
  for (const passage of passages) {
    if (!passage || !/^[A-Za-z0-9_-]{1,64}$/u.test(passage.sourceId) ||
        !/^[a-f0-9]{64}$/u.test(passage.sha256) || seen.has(passage.sourceId) ||
        !Number.isSafeInteger(passage.startLine) || passage.startLine < 1 || passage.startLine > 2_147_483_447 ||
        typeof passage.content !== 'string' || passage.content.length > 12_000) {
      throw new Error('INVALID_RESEARCH_PASSAGES');
    }
    seen.add(passage.sourceId);
    const lines = passage.content.split(/\r\n|[\r\n]/u).slice(0, 200);
    for (const [index, raw] of lines.entries()) {
      // Keep full original lines as evidence. Skip complex sentences and qualifiers.
      const line = raw.trim();
      if (line.length > 180 || /[;:!?,"“”()\[\]\/]/u.test(line)) continue;
      const match = /^([\p{L}][\p{L}\p{N} -]{1,60}?)\s+(?:is|are|was|were)\s+(not\s+)?([\p{L}][\p{L} -]{1,70})\.?$/iu.exec(line);
      if (!match) continue;
      const subject = match[1]!.trim().toLocaleLowerCase('en-US').replace(/\s+/gu, ' ');
      const predicate = match[3]!.trim().toLocaleLowerCase('en-US').replace(/\s+/gu, ' ');
      // Avoid treating hedged, conditional or coordinated text as a binary claim.
      if (/\b(?:may|might|could|should|must|would|if|unless|when|while|and|or|only|not|never|usually|sometimes|generally|likely|possibly)\b/u.test(subject + ' ' + predicate)) continue;
      const polarity = match[2] ? 'negated' : 'affirmed';
      const key = JSON.stringify([subject, predicate]);
      const group = groups.get(key) ?? [];
      if (!group.some(statement => statement.support.sourceId === passage.sourceId && statement.polarity === polarity)) {
        group.push({ subject, predicate, polarity, support: { sourceId: passage.sourceId, sha256: passage.sha256,
          startLine: passage.startLine + index, endLine: passage.startLine + index, quote: line } });
        groups.set(key, group);
      }
    }
  }
  const results: PassageComparison[] = [];
  for (const statements of groups.values()) {
    if (new Set(statements.map(s => s.support.sourceId)).size < 2 ||
        new Set(statements.map(s => s.polarity)).size < 2) continue;
    // Require opposing statements from distinct sources.
    if (!statements.some(a => statements.some(b => a.support.sourceId !== b.support.sourceId && a.polarity !== b.polarity))) continue;
    results.push({ subject: statements[0]!.subject, predicate: statements[0]!.predicate,
      kind: 'potential-disagreement', statements });
    if (results.length === 20) break;
  }
  return results;
}
