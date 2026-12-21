export type ThemePreference = 'system' | 'light' | 'dark';
export const THEME_STORAGE_KEY = 'echa.theme';
export function parseThemePreference(value: string | null): ThemePreference {
  return value === 'light' || value === 'dark' ? value : 'system';
}
export function resolvedTheme(preference: ThemePreference, systemDark: boolean): 'light' | 'dark' {
  return preference === 'system' ? systemDark ? 'dark' : 'light' : preference;
}
export function readThemePreference(): ThemePreference {
  try { return parseThemePreference(localStorage.getItem(THEME_STORAGE_KEY)); } catch { return 'system'; }
}
export function applyThemePreference(preference: ThemePreference, systemDark: boolean): void {
  const theme = resolvedTheme(preference, systemDark);
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.themePreference = preference;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#141c19' : '#f4f5f1');
}
export function saveThemePreference(preference: ThemePreference): boolean {
  try { localStorage.setItem(THEME_STORAGE_KEY, preference); return true; } catch { return false; }
}
/** Keep system and other-tab changes in sync throughout the application. */
export function installThemeSync(): () => void {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const apply = () => applyThemePreference(parseThemePreference(document.documentElement.dataset.themePreference ?? null), media.matches);
  const sync = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY || event.key === null) {
      document.documentElement.dataset.themePreference = readThemePreference(); apply();
    }
  };
  document.documentElement.dataset.themePreference = readThemePreference(); apply();
  media.addEventListener('change', apply); window.addEventListener('storage', sync);
  return () => { media.removeEventListener('change', apply); window.removeEventListener('storage', sync); };
}
