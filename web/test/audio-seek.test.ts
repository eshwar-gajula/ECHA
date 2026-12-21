import assert from 'node:assert/strict';
import test from 'node:test';
import { audioSeekPosition, audioSeekTime } from '../src/voice/audio-seek.js';

test('relative seeks clamp to the actual loaded interval', () => {
  assert.equal(audioSeekTime(-5, 20), 0); assert.equal(audioSeekTime(25, 20), 20);
  assert.equal(audioSeekTime(4.125, 20), 4.125);
  for (const [time, duration] of [[NaN, 1], [1, Infinity], [1, 0], [1, -1]]) assert.equal(audioSeekTime(time!, duration!), null);
});

test('precise seeks accept only bounded millisecond positions', () => {
  assert.equal(audioSeekPosition('0.125', .5), .125); assert.equal(audioSeekPosition('0.5', .5), .5);
  for (const value of ['', '-1', '0.501', '1e-1', '0.1234', '01', 'NaN']) assert.equal(audioSeekPosition(value, .5), null);
});
