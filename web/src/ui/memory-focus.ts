/** Prefer the next visible memory after deletion, then the previous one. */
export function memoryFocusCandidates(ids: readonly string[], removedId: string): string[] {
  const index = ids.indexOf(removedId);
  if (index < 0) return [];
  return [...ids.slice(index + 1), ...ids.slice(0, index).reverse()];
}

/** Do not move focus away from a control the user reached during an async action. */
export function mayRecoverMemoryFocus(active: Element | null, body: Element, previous: Element | null): boolean {
  return !active || active === body || active === previous;
}
