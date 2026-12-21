export type PaletteNavigationKey = 'ArrowDown' | 'ArrowUp' | 'Home' | 'End';

/** A refreshed result may disappear while it has keyboard focus. */
export function shouldRecoverPaletteFocus(open: boolean, previous: { isConnected: boolean } | null,
  active: unknown, body: unknown): boolean {
  return open && previous !== null && !previous.isConnected && (active === body || active === null);
}

/** Index -1 represents the search input. Arrow navigation cycles through it. */
export function nextPaletteFocus(current: number, count: number, key: PaletteNavigationKey): number | null {
  if (!Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(current) || current < -1 || current >= count) return null;
  if (key === 'Home' || key === 'End') {
    // Keep normal Home/End text editing behavior in the search field.
    return current < 0 ? null : key === 'Home' ? 0 : count - 1;
  }
  if (key === 'ArrowDown') return current === count - 1 ? -1 : current + 1;
  return current === -1 ? count - 1 : current - 1;
}
