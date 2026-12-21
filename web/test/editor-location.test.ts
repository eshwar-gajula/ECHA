import assert from 'node:assert/strict';
import test from 'node:test';
import { nextEditorLocation } from '../src/ui/editor-location';

test('editor requests preserve exact path and position and repeat for the same match', () => {
  const first = nextEditorLocation(null, 'src/example.ts', 12);
  assert.deepEqual(first, { path: 'src/example.ts', line: 12, column: 1, request: 1 });
  assert.deepEqual(nextEditorLocation(first, 'src/example.ts', 12), { path: 'src/example.ts', line: 12, column: 1, request: 2 });
  assert.deepEqual(nextEditorLocation(first, 'src/other.ts', 2, 4), { path: 'src/other.ts', line: 2, column: 4, request: 2 });
});

test('invalid source positions do not issue editor requests', () => {
  assert.equal(nextEditorLocation(null, '', 1), null);
  for (const line of [0, -1, NaN, 1.5, Infinity]) assert.equal(nextEditorLocation(null, 'a.ts', line), null);
  assert.equal(nextEditorLocation(null, 'a.ts', 1, 0), null);
});
