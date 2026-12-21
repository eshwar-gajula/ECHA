/** Reciprocal-rank fusion for independently ranked, project-scoped memory results.
 * The caller must validate scope and freshness before passing results here. */
export function fuseMemoryRanks<T extends { id: string }>(lists: readonly (readonly T[])[], limit: number): T[] {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || lists.length > 8 || lists.some(list => list.length > 128)) {
    throw new Error('INVALID_MEMORY_RANKS');
  }
  const ranked = new Map<string, { item: T; score: number; order: number }>();
  for (const list of lists) {
    const seen = new Set<string>();
    for (const [rank, item] of list.entries()) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const existing = ranked.get(item.id);
      if (existing) existing.score += 1 / (61 + rank);
      else ranked.set(item.id, { item, score: 1 / (61 + rank), order: ranked.size });
    }
  }
  return [...ranked.values()].sort((a, b) => b.score - a.score || a.order - b.order).slice(0, limit).map(entry => entry.item);
}
