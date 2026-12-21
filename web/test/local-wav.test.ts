import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_LOCAL_WAV_BYTES, normalizeLocalWav } from '../src/voice/local-wav.js';

function wav(rate: number, channels: number, frames: number, value: (frame: number, channel: number) => number) {
  const bytes = new Uint8Array(44 + frames * channels * 2), view = new DataView(bytes.buffer);
  const write = (offset: number, text: string) => bytes.set(Array.from(text, c => c.charCodeAt(0)), offset);
  write(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); write(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * channels * 2, true);
  view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true);
  write(36, 'data'); view.setUint32(40, frames * channels * 2, true);
  for (let f = 0; f < frames; f++) for (let c = 0; c < channels; c++)
    view.setInt16(44 + (f * channels + c) * 2, value(f, c), true);
  return bytes;
}
const signal = () => new AbortController().signal;
const invalid = (error: unknown) => error instanceof Error && error.message === 'AUDIO_INPUT_INVALID';

test('PCM16 stereo is downmixed without modifying the caller buffer', async () => {
  const input = wav(16_000, 2, 4_000, (_f, c) => c ? -8192 : 16384);
  const original = input.slice();
  const pending = normalizeLocalWav(input, signal());
  input.fill(0); // The operation uses its own snapshot.
  const samples = await pending;
  assert.equal(samples.length, 4_000);
  assert.ok(samples.every(v => v === 0.125));
  assert.equal(original[0], 82);
  assert.ok(input.every(v => v === 0));
});

test('resampling preserves duration and DC at low and high input rates', async () => {
  for (const rate of [8_000, 22_050, 44_100, 48_000, 96_000]) {
    const samples = await normalizeLocalWav(wav(rate, 1, rate / 2, () => 8192), signal());
    assert.equal(samples.length, 8_000);
    assert.ok(samples.every(v => Math.abs(v - 0.25) < 0.0001));
  }
});

test('rejects invalid headers, truncated chunks, unsupported codecs and inconsistent PCM layout', async () => {
  const good = wav(16_000, 1, 4_000, () => 0);
  const cases = [
    good.slice(0, 43), good.slice(0, -1), new Uint8Array(MAX_LOCAL_WAV_BYTES + 1),
    ...[
      (v: DataView) => v.setUint32(4, 1, true),
      (v: DataView) => v.setUint16(20, 3, true),
      (v: DataView) => v.setUint16(22, 3, true),
      (v: DataView) => v.setUint32(24, 192_000, true),
      (v: DataView) => v.setUint32(28, 1, true),
      (v: DataView) => v.setUint16(32, 4, true),
      (v: DataView) => v.setUint16(34, 8, true),
      (v: DataView) => v.setUint32(40, 0xffffffff, true)
    ].map(change => { const copy = good.slice(); change(new DataView(copy.buffer)); return copy; })
  ];
  for (const input of cases) await assert.rejects(normalizeLocalWav(input, signal()), invalid);
});

test('duration bounds and cancellation are enforced', async () => {
  await assert.rejects(normalizeLocalWav(wav(8_000, 1, 1999, () => 0), signal()), /AUDIO_DURATION_INVALID/u);
  await assert.rejects(normalizeLocalWav(wav(8_000, 1, 480_001, () => 0), signal()), /AUDIO_DURATION_INVALID/u);
  const controller = new AbortController();
  const pending = normalizeLocalWav(wav(48_000, 1, 48_000, () => 0), controller.signal);
  controller.abort();
  await assert.rejects(pending, error => error instanceof Error && error.name === 'AbortError');
  await assert.rejects(normalizeLocalWav(wav(16_000, 1, 4_000, () => 0), controller.signal),
    error => error instanceof Error && error.name === 'AbortError');
});
