import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_LOCAL_WAV_BYTES } from '../src/voice/local-wav.js';
import { audioImportRange, audioTranscriptExport, isLocalWavFile, MAX_IMPORTED_TRANSCRIPT, MAX_TRANSCRIPT_IMPORT_BYTES, parseAudioTranscript, reviewedAudioTranscript } from '../src/ui/audio-transcription-validation.js';

test('audio interval controls accept bounded decimal seconds only', () => {
  assert.deepEqual(audioImportRange('61.125', '0.25'), { startSeconds: 61.125, durationSeconds: .25 });
  assert.deepEqual(audioImportRange('0', '60'), { startSeconds: 0, durationSeconds: 60 });
  for (const [start, duration] of [['-1', '1'], ['1e2', '1'], ['0', '0.249'], ['0', '60.001'],
    ['86401', '1'], ['0', '1.0001'], ['', '1'], ['0', ''], ['01', '1']]) {
    assert.equal(audioImportRange(start!, duration!), null, `${start} / ${duration}`);
  }
});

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

test('transcript export contains reviewed UTF-8 text and rejects malformed Unicode or invalid input', async () => {
  const blob = audioTranscriptExport('  Reviewed café 🎙\nsecond line  ');
  assert.ok(blob); assert.equal(blob.type, 'text/plain;charset=utf-8');
  assert.equal(await blob.text(), 'Reviewed café 🎙\nsecond line');
  for (const value of ['', 'bad\0text', '\uD800', '\uDC00', 'x'.repeat(MAX_IMPORTED_TRANSCRIPT + 1)])
    assert.equal(audioTranscriptExport(value), null);
});

test('transcript import decodes UTF-8 and normalizes line endings without accepting invalid content', () => {
  const encode = (text: string) => new TextEncoder().encode(text);
  assert.equal(parseAudioTranscript(encode('\uFEFF  Café 🎙\r\nSecond line\rThird  ')), 'Café 🎙\nSecond line\nThird');
  for (const bytes of [encode(''), encode('  '), encode('bad\0text'), encode('x'.repeat(MAX_IMPORTED_TRANSCRIPT + 1)),
    new Uint8Array([0xc3, 0x28]), new Uint8Array(MAX_TRANSCRIPT_IMPORT_BYTES + 1)]) assert.equal(parseAudioTranscript(bytes), null);
});
