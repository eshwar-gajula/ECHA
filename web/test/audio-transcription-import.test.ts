import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_LOCAL_WAV_BYTES } from '../src/voice/local-wav.js';
import { isLocalWavFile, MAX_IMPORTED_TRANSCRIPT, reviewedAudioTranscript } from '../src/ui/audio-transcription-validation.js';

test('WAV selection bounds file size and rejects mismatched media types', () => {
  const file = (name: string, size: number, type: string) => ({ name, size, type });
  assert.equal(isLocalWavFile(file('voice.WAV', MAX_LOCAL_WAV_BYTES, 'audio/wav')), true);
  assert.equal(isLocalWavFile(file('voice.wav', 44, '')), true);
  for (const value of [file('voice.wav', 43, 'audio/wav'), file('voice.wav', MAX_LOCAL_WAV_BYTES + 1, ''),
    file('voice.mp3', 100, 'audio/wav'), file('voice.wav.exe', 100, ''), file('voice.wav', 100, 'audio/mpeg')])
    assert.equal(isLocalWavFile(value), false);
});

test('reviewed transcript is bounded, trimmed and rejects control characters', () => {
  assert.equal(reviewedAudioTranscript('  Hello\nworld  '), 'Hello\nworld');
  assert.equal(reviewedAudioTranscript('x'.repeat(MAX_IMPORTED_TRANSCRIPT))?.length, MAX_IMPORTED_TRANSCRIPT);
  for (const value of [' ', 'x'.repeat(MAX_IMPORTED_TRANSCRIPT + 1), 'Hello\0world', '\u001b[31m'])
    assert.equal(reviewedAudioTranscript(value), null);
});
