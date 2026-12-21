import assert from 'node:assert/strict';
import test from 'node:test';
import { createSpeechOutputTiming } from '../src/voice/speech-output-timing';

test('speech output timing measures generation and user-initiated playback once', () => {
  let now = 100;
  const timing = createSpeechOutputTiming(() => now);
  timing.played();
  assert.deepEqual(timing.snapshot(), { generationMs: null, requestToPlaybackMs: null });
  now = 350; timing.ready();
  now = 900; timing.ready(); timing.played();
  now = 1100; timing.played();
  assert.deepEqual(timing.snapshot(), { generationMs: 250, requestToPlaybackMs: 800 });
});

test('invalid clock ordering is not reported as a negative latency', () => {
  let now = 100;
  const timing = createSpeechOutputTiming(() => now);
  now = 90; timing.ready(); timing.played();
  assert.deepEqual(timing.snapshot(), { generationMs: null, requestToPlaybackMs: null });
});
