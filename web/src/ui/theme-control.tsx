import { useEffect, useState } from 'react';
import { applyThemePreference, parseThemePreference, readThemePreference, saveThemePreference, THEME_STORAGE_KEY, type ThemePreference } from './theme-preference';

export function ThemeControl() {
  const [preference, setPreference] = useState<ThemePreference>(readThemePreference);
  const [storageError, setStorageError] = useState(false);
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (event.key === THEME_STORAGE_KEY || event.key === null) setPreference(readThemePreference()); };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  function change(value: ThemePreference) {
    setPreference(value); setStorageError(!saveThemePreference(value));
    applyThemePreference(value, window.matchMedia('(prefers-color-scheme: dark)').matches);
  }
  return <section className="inspector-section theme-control" aria-labelledby="theme-heading">
    <h3 id="theme-heading">Appearance</h3>
    <label htmlFor="theme-preference">Color theme</label>
    <select id="theme-preference" value={preference} onChange={event => change(parseThemePreference(event.target.value))}>
      <option value="system">System default</option><option value="light">Light</option><option value="dark">Dark</option>
    </select>
    <p className="help-text">System default follows your device’s color setting.</p>
    {storageError && <p role="alert">Theme applied for this session. Browser storage is unavailable.</p>}
  </section>;
}
