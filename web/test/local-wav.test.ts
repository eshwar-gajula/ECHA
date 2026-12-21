import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_LOCAL_WAV_BYTES, normalizeLocalWav, selectLocalWavPreview } from '../src/voice/local-wav.js';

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

test('selects a precise interval from a long stereo WAV without copying other samples into inference', async () => {
  const input = wav(16_000, 2, 16_000 * 65, (frame, channel) =>
    frame >= 16_000 * 61 && frame < 16_000 * 61.5 ? (channel ? -8192 : 16384) : 0);
  await assert.rejects(normalizeLocalWav(input, signal()), /AUDIO_DURATION_INVALID/u);
  const samples = await normalizeLocalWav(input, signal(), { startSeconds: 61, durationSeconds: .5 });
  assert.equal(samples.length, 8000);
  assert.ok(samples.every(sample => sample === .125));
  assert.equal(input[0], 82, 'the original file bytes remain unchanged');
  samples.fill(0);
});

test('rejects invalid, overflowing and out-of-file intervals and honors cancellation', async () => {
  const input = wav(16_000, 1, 16_000, () => 0);
  for (const range of [ { startSeconds: -1, durationSeconds: .5 }, { startSeconds: NaN, durationSeconds: 1 },
    { startSeconds: 0, durationSeconds: .24 }, { startSeconds: 0, durationSeconds: 61 },
    { startSeconds: .75, durationSeconds: .5 }, { startSeconds: Number.MAX_VALUE, durationSeconds: 1 } ]) {
    await assert.rejects(normalizeLocalWav(input, signal(), range), /AUDIO_RANGE_INVALID/u);
  }
  const controller = new AbortController();
  const pending = normalizeLocalWav(input, controller.signal, { startSeconds: .25, durationSeconds: .5 });
  controller.abort(); await assert.rejects(pending, error => error instanceof Error && error.name === 'AbortError');
});

test('accepts a minimum interval at sample rates without an exact quarter-second frame', async () => {
  const samples = await normalizeLocalWav(wav(11_025, 1, 11_025, () => 8192), signal(),
    { startSeconds: .25, durationSeconds: .25 });
  assert.equal(samples.length, 4000);
  assert.ok(samples.every(sample => Math.abs(sample - .25) < .0001));
  samples.fill(0);
});

test('interval preview is a valid stereo PCM WAV with exactly the frames used for transcription', async () => {
  const rate = 11_025;
  const input = wav(rate, 2, rate * 2, (frame, channel) => ((frame % 1000) - 500) * (channel ? -2 : 1));
  const original = input.slice(), range = { startSeconds: .25, durationSeconds: .5 };
  const preview = selectLocalWavPreview(input, range, signal());
  const frames = Math.round(range.durationSeconds * rate), start = Math.round(range.startSeconds * rate);
  assert.equal(preview.length, 44 + frames * 4);
  assert.deepEqual(preview.subarray(44), input.subarray(44 + start * 4, 44 + (start + frames) * 4));
  assert.deepEqual(input, original, 'preview does not alter the original');
  const direct = await normalizeLocalWav(input, signal(), range), decoded = await normalizeLocalWav(preview, signal());
  assert.deepEqual(decoded, direct);
  direct.fill(0); decoded.fill(0); preview.fill(0);
});

test('interval preview rejects invalid ranges, malformed input and cancellation', () => {
  const input = wav(16_000, 1, 16_000, () => 1234);
  for (const range of [{ startSeconds: -.1, durationSeconds: 1 }, { startSeconds: 0, durationSeconds: .1 },
    { startSeconds: .8, durationSeconds: .5 }, { startSeconds: NaN, durationSeconds: 1 }])
    assert.throws(() => selectLocalWavPreview(input, range, signal()), /AUDIO_RANGE_INVALID/u);
  assert.throws(() => selectLocalWavPreview(input.subarray(0, 40), { startSeconds: 0, durationSeconds: .5 }, signal()), /AUDIO_INPUT_INVALID/u);
  const controller = new AbortController(); controller.abort();
  assert.throws(() => selectLocalWavPreview(input, { startSeconds: 0, durationSeconds: .5 }, controller.signal),
    error => error instanceof Error && error.name === 'AbortError');
});
