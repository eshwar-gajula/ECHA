import type { MemoryItem } from '../api';

/** A refreshed revision is the base for the next explicit save. */
export function recoverMemoryCorrection(draft: string, latest: MemoryItem, keepDraft: boolean) {
  return { base: latest, draft: keepDraft ? draft : latest.content, reviewLatest: keepDraft ? latest : null };
}
