import assert from 'node:assert/strict';
import test from 'node:test';
import { codeBlockPreview } from '../src/ui/code-block-preview.js';

test('short code remains complete and long code previews are bounded by lines and characters', () => {
  assert.deepEqual(codeBlockPreview('one\ntwo'), { text: 'one\ntwo', lines: 2, characters: 7, collapsible: false });
  const source = Array.from({ length: 100 }, (_, index) => `line ${index}`).join('\n');
  const preview = codeBlockPreview(source);
  assert.equal(preview.lines, 100); assert.equal(preview.characters, source.length);
  assert.equal(preview.collapsible, true); assert.equal(preview.text.split('\n').length, 24);
  assert.equal(preview.text.includes('line 24'), false);
  const wide = codeBlockPreview('x'.repeat(2000));
  assert.equal(wide.text.length, 1200); assert.equal(wide.characters, 2000); assert.equal(wide.collapsible, true);
});
