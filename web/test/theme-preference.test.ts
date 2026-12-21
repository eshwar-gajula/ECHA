import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parseThemePreference, resolvedTheme } from '../src/ui/theme-preference';

test('theme preference validates stored values and follows system only when selected', () => {
  assert.equal(parseThemePreference(null), 'system');
  assert.equal(parseThemePreference('unexpected'), 'system');
  for (const preference of ['system', 'light', 'dark'] as const) assert.equal(parseThemePreference(preference), preference);
  assert.equal(resolvedTheme('system', true), 'dark');
  assert.equal(resolvedTheme('system', false), 'light');
  assert.equal(resolvedTheme('light', true), 'light');
  assert.equal(resolvedTheme('dark', false), 'dark');
});

test('early theme initialization and application use the same storage key', () => {
  const init = readFileSync(new URL('../public/theme-init.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(init, /echa\.theme/u);
  assert.match(html, /<script src="\/theme-init\.js"><\/script>/u);
});
