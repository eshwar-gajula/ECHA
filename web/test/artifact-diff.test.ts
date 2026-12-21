import assert from 'node:assert/strict';
import test from 'node:test';
import { diffArtifactLines } from '../src/ui/artifact-diff.js';

test('artifact diff identifies additions and removals while preserving unchanged lines', () => {
  const result = diffArtifactLines('Heading\nold line\nkeep this', 'Heading\nnew line\nkeep this');
  assert.deepEqual(result.lines.map(line => [line.kind, line.text]), [
    ['same', 'Heading'], ['removed', 'old line'], ['added', 'new line'], ['same', 'keep this']
  ]);
  assert.equal(result.truncated, false);
});

test('artifact diff handles insertions, deletions, CRLF and empty inputs', () => {
  assert.deepEqual(diffArtifactLines('a\r\nb\r\nc', 'a\r\nc\r\nd').lines.map(line => line.kind), [
    'same', 'removed', 'same', 'added'
  ]);
  assert.deepEqual(diffArtifactLines('', 'new').lines.map(line => line.kind), ['removed', 'added']);
});

test('large artifact diff returns a bounded summary instead of allocating an unbounded table', () => {
  const result = diffArtifactLines(Array.from({ length: 500 }, (_, index) => `old-${index}`).join('\n'),
    Array.from({ length: 500 }, (_, index) => `new-${index}`).join('\n'));
  assert.equal(result.truncated, true);
  assert.ok(result.lines.length <= 1_200);
  assert.match(result.lines.find(line => line.kind === 'removed')?.text ?? '', /omitted from this large diff/u);
});
