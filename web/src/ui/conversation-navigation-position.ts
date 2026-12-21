/** Navigation is limited to the currently loaded history window. */
export function conversationNavigationTarget(position: number, count: number, direction: 'first' | 'previous' | 'next' | 'last'): number | null {
  if (!Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(position) || position < 0 || position >= count) return null;
  const next = direction === 'first' ? 0 : direction === 'last' ? count - 1 : position + (direction === 'next' ? 1 : -1);
  return next >= 0 && next < count && next !== position ? next : null;
}

/** Accept a one-based whole message number without coercing decimals or exponent notation. */
export function parseConversationNavigationPosition(value: string, count: number): number | null {
  if (!/^\d+$/u.test(value.trim()) || !Number.isSafeInteger(count) || count < 1) return null;
  const number = Number(value.trim());
  return Number.isSafeInteger(number) && number >= 1 && number <= count ? number - 1 : null;
}
