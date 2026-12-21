import assert from 'node:assert/strict';
import test from 'node:test';
import { canResumeSpeechSequence, nextSpeechSection } from '../src/voice/speech-sequence';

test('sequence advances exactly one section and stops at the end', () => {
  assert.equal(nextSpeechSection(0, 0, 3), 1);
  assert.equal(nextSpeechSection(1, 1, 3), 2);
  assert.equal(nextSpeechSection(2, 2, 3), null);
});

test('stale, disabled or invalid sequences cannot advance', () => {
  for (const [current, displayed, count] of [[null, 0, 3], [0, 1, 3], [-1, -1, 3], [0.5, 0.5, 3], [0, 0, 0], [0, 0, Infinity]] as const) {
    assert.equal(nextSpeechSection(current, displayed, count), null);
  }
});

test('resume requires the same paused, prepared sequence section', () => {
  assert.equal(canResumeSpeechSequence(2, 2, true, true), true);
  for (const [current, displayed, hasAudio, paused] of [
    [null, 2, true, true], [1, 2, true, true], [2, 2, false, true], [2, 2, true, false],
    [-1, -1, true, true], [0.5, 0.5, true, true], [NaN, NaN, true, true]
  ] as const) assert.equal(canResumeSpeechSequence(current, displayed, hasAudio, paused), false);
});
