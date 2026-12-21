import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

function luminance(hex: string) {
  const channels = hex.match(/../gu)!.map(value => parseInt(value, 16) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
}

test('generated dark focus indicators contrast with the dark surface layers', () => {
  const css = readFileSync(new URL('../src/ui/theme-dark.generated.css', import.meta.url), 'utf8');
  const outlines = [...css.matchAll(/\boutline(?:-color)?:[^;]*#([a-f\d]{6})(?:[a-f\d]{2})?\b/giu)];
  assert.ok(outlines.length > 20, 'Expected generated focus indicators');
  for (const [, color] of outlines) for (const surface of ['202b25', '1b251f', '304b39']) {
    const a = luminance(color!), b = luminance(surface);
    assert.ok((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 3, 'Focus indicator needs 3:1 contrast');
  }
});

test('generated dark theme matches the source styles', () => {
  const script = fileURLToPath(new URL('../scripts/generate-dark-theme.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, '--check'], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
});
