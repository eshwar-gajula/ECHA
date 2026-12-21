export type PaletteNavigationKey = 'ArrowDown' | 'ArrowUp' | 'Home' | 'End';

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
