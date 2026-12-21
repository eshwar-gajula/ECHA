import assert from 'node:assert/strict';
import test from 'node:test';
import { nextPaletteFocus, shouldRecoverPaletteFocus } from '../src/ui/command-palette-keyboard';

test('removed asynchronous results restore search focus only while the palette still owns focus', () => {
  const body = {}, elsewhere = {};
  assert.equal(shouldRecoverPaletteFocus(true, { isConnected: false }, body, body), true);
  assert.equal(shouldRecoverPaletteFocus(true, { isConnected: false }, null, body), true);
  assert.equal(shouldRecoverPaletteFocus(true, { isConnected: false }, elsewhere, body), false);
  assert.equal(shouldRecoverPaletteFocus(true, { isConnected: true }, body, body), false);
  assert.equal(shouldRecoverPaletteFocus(false, { isConnected: false }, body, body), false);
  assert.equal(shouldRecoverPaletteFocus(true, null, body, body), false);
});

test('arrow navigation reaches every result and returns to search in either direction', () => {
  const walk = (start: number, key: 'ArrowDown' | 'ArrowUp') => {
    const visited: number[] = [];
    let current = start;
    for (let step = 0; step < 4; step++) { current = nextPaletteFocus(current, 3, key)!; visited.push(current); }
    return visited;
  };
  assert.deepEqual(walk(-1, 'ArrowDown'), [0, 1, 2, -1]);
  assert.deepEqual(walk(-1, 'ArrowUp'), [2, 1, 0, -1]);
  assert.equal(nextPaletteFocus(0, 1, 'ArrowDown'), -1);
  assert.equal(nextPaletteFocus(0, 1, 'ArrowUp'), -1);
});

test('Home and End navigate results without intercepting editing in the search field', () => {
  assert.equal(nextPaletteFocus(1, 3, 'Home'), 0);
  assert.equal(nextPaletteFocus(1, 3, 'End'), 2);
  assert.equal(nextPaletteFocus(-1, 3, 'Home'), null);
  assert.equal(nextPaletteFocus(-1, 3, 'End'), null);
});

test('empty or invalid result positions leave keyboard handling to the browser', () => {
  for (const [current, count] of [[-1, 0], [0, 0], [-2, 3], [3, 3], [0.5, 3], [-1, Infinity]]) {
    assert.equal(nextPaletteFocus(current!, count!, 'ArrowDown'), null);
  }
});
