import assert from 'node:assert/strict';
import test from 'node:test';
import { applySpeechPlaybackSpeed, SPEECH_PLAYBACK_SPEEDS, speechPlaybackSpeed } from '../src/voice/speech-playback-speed.js';

test('accepts only supported speech speed choices', () => {
  for (const speed of SPEECH_PLAYBACK_SPEEDS) {
    assert.equal(speechPlaybackSpeed(speed), speed);
    assert.equal(speechPlaybackSpeed(String(speed)), speed);
  }
  for (const value of ['', ' 1', '1e0', '1.0', '0', '3', 'NaN', NaN, Infinity, -1, .8])
    assert.equal(speechPlaybackSpeed(value), null);
});

test('applies speed and preserves pitch for current and subsequent media playback', () => {
  const player = { playbackRate: 1, defaultPlaybackRate: 1, preservesPitch: false };
  applySpeechPlaybackSpeed(player, 1.5);
  assert.deepEqual(player, { playbackRate: 1.5, defaultPlaybackRate: 1.5, preservesPitch: true });
  applySpeechPlaybackSpeed(player, .75);
  assert.equal(player.playbackRate, .75);
});
