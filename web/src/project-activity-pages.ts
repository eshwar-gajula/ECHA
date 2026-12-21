/** Merge live updates into a paginated timeline without displaying older cached
 * events ahead of the history page that owns them. */
export function projectActivityPages<T extends { sequence: number }>(recent: readonly T[], pages: readonly { events: readonly T[] }[]): T[] {
  const firstPage = pages[0]?.events;
  const firstPageOldest = firstPage?.reduce((oldest, event) => Math.min(oldest, event.sequence), Infinity);
  const bySequence = new Map<number, T>();
  for (const event of recent) {
    if (firstPageOldest === undefined || firstPageOldest === Infinity || event.sequence >= firstPageOldest) bySequence.set(event.sequence, event);
  }
  for (const page of pages) for (const event of page.events) bySequence.set(event.sequence, event);
  return [...bySequence.values()].sort((a, b) => b.sequence - a.sequence);
}
