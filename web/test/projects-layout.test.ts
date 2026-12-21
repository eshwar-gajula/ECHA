import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('../src/ui/projects-workspace.css', import.meta.url), 'utf8');

test('project instructions allow intrinsic content to shrink at narrow widths', () => {
  assert.match(css, /\.project-instructions-form\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/u);
  assert.match(css, /\.project-instructions-form textarea\s*\{[^}]*max-width:\s*100%;[^}]*min-width:\s*0/u);
  assert.match(css, /\.project-instructions-conflict\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%/u);
  assert.match(css, /\.projects-current,\s*\.project-instructions,\s*\.project-card\s*\{\s*overflow-wrap:\s*anywhere/u);
  assert.match(css, /@media\s*\(max-width:\s*700px\)\s*\{\s*\.project-contents-grid\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/u);
});
