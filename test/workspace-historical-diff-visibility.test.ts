import assert from 'node:assert/strict';
import test from 'node:test';
import { compareHistoricalText } from '../src/workspace-git-historical-diff.js';

test('large historical diffs retain late changes with ordered surrounding context', () => {
  const prefix = Array.from({ length: 800 }, (_, i) => 'line ' + i + '\n').join('');
  const diff = compareHistoricalText(prefix + 'old\nend\n', prefix + 'new\nend\n');
  assert.equal(diff.truncated, true);
  assert.equal(diff.lines.length, 500);
  assert.deepEqual(diff.lines.filter(line => line.kind !== 'context').map(line => [line.kind, line.text]), [
    ['removed', 'old'], ['added', 'new']
  ]);
  assert.equal(diff.lines.at(-1)?.text, 'end');
  assert.ok(diff.lines.every((line, index, lines) => index === 0 || (line.oldLine ?? Infinity) >= (lines[index - 1]!.oldLine ?? 0) || line.kind === 'added'));
});

test('large entirely changed diffs stay bounded and preserve line endings', () => {
  const diff = compareHistoricalText('old\r\n'.repeat(700), 'new\n'.repeat(700));
  assert.equal(diff.truncated, true);
  assert.equal(diff.lines.length, 500);
  assert.equal(diff.lines.filter(line => line.kind === 'removed').length, 250);
  assert.equal(diff.lines.filter(line => line.kind === 'added').length, 250);
  assert.equal(diff.lines[0]?.ending, 'crlf');
  assert.equal(diff.lines.at(-1)?.newLine, 250);
});
