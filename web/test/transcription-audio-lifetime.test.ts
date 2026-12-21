import assert from 'node:assert/strict';
import test from 'node:test';
import { withTranscriptionAudio } from '../src/voice/transcription-audio-lifetime';

test('raw PCM is cleared before inference and resampled PCM is cleared after success', async () => {
  const raw = new Float32Array(8_000).fill(0.2);
  let resampled: Float32Array | undefined;
  const result = await withTranscriptionAudio(raw.buffer, 16_000, async audio => {
    resampled = audio;
    assert.ok(raw.every(value => value === 0));
    assert.ok(audio.some(value => value !== 0));
    return 'transcript';
  });
  assert.equal(result, 'transcript');
  assert.ok(resampled?.every(value => value === 0));
});

test('inference and resampling failures clear all owned PCM', async () => {
  const raw = new Float32Array(8_000).fill(0.2);
  let resampled: Float32Array | undefined;
  await assert.rejects(withTranscriptionAudio(raw.buffer, 16_000, async audio => {
    resampled = audio;
    throw new Error('inference failed');
  }), /inference failed/u);
  assert.ok(raw.every(value => value === 0));
  assert.ok(resampled?.every(value => value === 0));
  const invalid = new Float32Array(8_000).fill(0.2);
  invalid[10] = Number.NaN;
  await assert.rejects(withTranscriptionAudio(invalid.buffer, 16_000, async () => 'unexpected'), /INVALID_AUDIO/u);
  assert.ok(invalid.every(value => value === 0));
});
