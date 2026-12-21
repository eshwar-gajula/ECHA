/** Restore focus after a pending action disables its trigger, unless the user moved elsewhere. */
export function shouldRestoreInboxFocus(active: Element | null, trigger: Element | null, body: Element): boolean {
  return active === body || active === trigger || active === null;
}

/** A confirmation may restore its opener while focus is in the group or was
 * dropped to the document during a disabled/loading state. */
export function shouldRestoreConfirmationFocus(active: Element | null, trigger: Element | null,
  group: Element | null, body: Element): boolean {
  return shouldRestoreInboxFocus(active, trigger, body) || !!(active && group?.contains(active));
}

export function continueTaskAccessibleName(title: string): string {
  return `Continue task: ${title}`;
}

/** Navigate the currently visible pending decisions without wrapping. */
export function inboxDecisionTarget(ids: readonly string[], selected: string | null, direction: 'previous' | 'next'): string | null {
  const index = selected ? ids.indexOf(selected) : -1;
  if (index < 0) return direction === 'next' ? ids[0] ?? null : null;
  return ids[index + (direction === 'next' ? 1 : -1)] ?? null;
}
