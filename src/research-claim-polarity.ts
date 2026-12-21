export type CopularStatement = { subject: string; verb: string; predicate: string; negated: boolean };

/** Recognize a narrow literal form for review. Complex language is left to the reviewer. */
export function copularStatement(value: string): CopularStatement | undefined {
  const line = value.normalize('NFC').trim().replace(/\.$/u, '');
  if (line.length > 180 || /[\r\n;:!?,"“”‘’()\[\]\/]/u.test(line)) return;
  const match = /^([\p{L}][\p{L}\p{N} -]{1,60}?)\s+(is|are|was|were)\s+(not\s+)?([\p{L}][\p{L}\p{N} -]{1,70})$/iu.exec(line);
  if (!match) return;
  const normalize = (part: string) => part.toLocaleLowerCase('en-US').replace(/\s+/gu, ' ').trim();
  const subject = normalize(match[1]!), verb = normalize(match[2]!), predicate = normalize(match[4]!);
  // Conditions, qualifications and coordination can change the meaning of negation.
  if (/\b(?:may|might|could|should|must|would|if|unless|when|while|and|or|only|not|never|usually|sometimes|generally|likely|possibly|that|which|whether|allegedly|reportedly)\b/u.test(`${subject} ${predicate}`)) return;
  return { subject, verb, predicate, negated: !!match[3] };
}

/** Detect opposite explicit polarity for the same literal statement. This is not a truth test. */
export function hasOpposingResearchStatement(claim: string, sourceLine: string): boolean {
  const a = copularStatement(claim), b = copularStatement(sourceLine);
  return !!a && !!b && a.subject === b.subject && a.verb === b.verb &&
    a.predicate === b.predicate && a.negated !== b.negated;
}
