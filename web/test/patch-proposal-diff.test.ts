import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PatchProposalDiff } from '../src/ui/patch-proposal-diff';

function render(operation: 'create' | 'replace', original: string, proposed: string) {
  return renderToStaticMarkup(createElement(PatchProposalDiff, { path: 'src/file.ts', operation, original, proposed }));
}

test('replacement identifies added and removed lines and retains exact full contents', () => {
  const html = render('replace', 'one\nold\nthree', 'one\nnew\nthree');
  assert.match(html, /aria-label="Proposed line differences"/u);
  assert.match(html, /Removed 2/u); assert.match(html, /Added 2/u); assert.match(html, /Unchanged 3/u);
  assert.match(html, /Full original and proposed contents/u);
  assert.match(html, /aria-label="Original contents"/u); assert.match(html, /aria-label="Proposed contents"/u);
});

test('creation and line-ending changes are described explicitly', () => {
  const created = render('create', '', '<script>');
  assert.match(created, /does not exist yet/u); assert.match(created, /&lt;script&gt;/u);
  assert.doesNotMatch(created, /Proposed line differences/u);
  assert.match(render('replace', 'one\r\ntwo', 'one\ntwo'), /Only line endings differ/u);
});

test('large comparisons show the full-content review instead of a partial diff', () => {
  const a = Array.from({ length: 500 }, (_, i) => `old ${i}`).join('\n');
  const b = Array.from({ length: 500 }, (_, i) => `new ${i}`).join('\n');
  const html = render('replace', a, b);
  assert.match(html, /too large to display completely/u); assert.match(html, /<details open=""/u);
  assert.doesNotMatch(html, /Proposed line differences/u);
});
