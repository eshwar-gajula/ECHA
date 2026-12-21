import assert from 'node:assert/strict';
import test from 'node:test';
import { repeatSeekTarget, speechRepeatRange } from '../src/voice/speech-repeat.js';

test('repeat accepts millisecond ranges within loaded audio', () => {
  assert.deepEqual(speechRepeatRange('0.05', '0.3', .3), { start: .05, end: .3 });
  assert.deepEqual(speechRepeatRange('0', '12.345', 12.3456), { start: 0, end: 12.345 });
});

test('repeat rejects invalid input, short ranges and unknown duration', () => {
  for (const [start, end, duration] of [['-1', '1', 2], ['0', '0.249', 1], ['0', '1.001', 1],
    ['1', '0', 2], ['1e0', '2', 3], ['', '1', 1], ['0', '1.0001', 2], ['0', '1', Infinity], ['0', '1', NaN]] as const)
    assert.equal(speechRepeatRange(start, end, duration), null);
});

test('repeat seeks at the end or when native controls leave the interval', () => {
  const range = { start: .5, end: 1.5 };
  assert.equal(repeatSeekTarget(.5, range), null);
  assert.equal(repeatSeekTarget(1.49, range), null);
  for (const time of [0, 1.5, 9, NaN]) assert.equal(repeatSeekTarget(time, range), .5);
});
