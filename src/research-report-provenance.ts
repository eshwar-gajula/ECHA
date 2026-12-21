import { researchSourceOrigin } from './research-source-origin.js';

export type ResearchSourceGroup = { kind: 'shared-origin' | 'identical-content'; sourceIndexes: number[] };

/** Report observable duplication cues without asserting independent authorship. */
export function researchReportSourceGroups(sources: readonly { url: string; sha256: string }[]): ResearchSourceGroup[] {
  if (sources.length > 20) throw new Error('INVALID_RESEARCH_REPORT');
  const origins = new Map<string, number[]>(), hashes = new Map<string, number[]>();
  for (const [index, source] of sources.entries()) {
    const origin = researchSourceOrigin(source.url);
    if (!/^[a-f0-9]{64}$/u.test(source.sha256)) throw new Error('INVALID_RESEARCH_REPORT');
    for (const [groups, key] of [[origins, origin], [hashes, source.sha256]] as const) {
      const indexes = groups.get(key) ?? [];
      indexes.push(index); groups.set(key, indexes);
    }
  }
  const result: ResearchSourceGroup[] = [];
  for (const [kind, groups] of [['shared-origin', origins], ['identical-content', hashes]] as const) {
    for (const indexes of groups.values()) if (indexes.length > 1) result.push({ kind, sourceIndexes: indexes });
  }
  return result;
}

export function researchSourceGroupLabel(group: ResearchSourceGroup): string {
  return group.kind === 'shared-origin'
    ? 'share a recorded HTTPS host after removing the www prefix and do not establish independent confirmation'
    : 'have identical saved text hashes and do not establish independent confirmation';
}
