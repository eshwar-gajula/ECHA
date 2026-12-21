import { LOCAL_SPEECH_SAMPLE_RATE, MAX_LOCAL_SPEECH_SAMPLE_RATE, MAX_LOCAL_SPEECH_SECONDS,
  MIN_LOCAL_SPEECH_SAMPLE_RATE, MIN_LOCAL_SPEECH_SECONDS } from './audio';

export const MAX_LOCAL_WAV_BYTES = 24 * 1024 * 1024;
export type LocalWavRange = { startSeconds: number; durationSeconds: number };

function parseWav(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const id = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  const invalid = () => { throw new Error('AUDIO_INPUT_INVALID'); };
  if (id(0) !== 'RIFF' || view.getUint32(4, true) !== bytes.length - 8 || id(8) !== 'WAVE') invalid();
  let channels = 0, rate = 0, alignment = 0, dataStart = -1, dataLength = 0, chunks = 0;
  for (let offset = 12; offset < bytes.length;) {
    if (++chunks > 128 || offset + 8 > bytes.length) invalid();
    const chunk = id(offset), length = view.getUint32(offset + 4, true);
    const start = offset + 8, end = start + length, next = end + (length & 1);
    if (next > bytes.length) invalid();
    if (chunk === 'fmt ') {
      if (channels || (length !== 16 && length !== 18) || view.getUint16(start, true) !== 1 ||
          (length === 18 && view.getUint16(start + 16, true) !== 0)) invalid();
      channels = view.getUint16(start + 2, true); rate = view.getUint32(start + 4, true);
      alignment = view.getUint16(start + 12, true);
      if ((channels !== 1 && channels !== 2) || rate < MIN_LOCAL_SPEECH_SAMPLE_RATE || rate > MAX_LOCAL_SPEECH_SAMPLE_RATE ||
          view.getUint16(start + 14, true) !== 16 || alignment !== channels * 2 ||
          view.getUint32(start + 8, true) !== rate * alignment) invalid();
    } else if (chunk === 'data') {
      if (!channels || dataStart !== -1) invalid();
      dataStart = start; dataLength = length;
    }
    offset = next;
  }
  if (dataStart < 0 || !alignment || dataLength % alignment) invalid();
  return { view, channels, rate, alignment, dataStart, frames: dataLength / alignment };
}

function selectFrames(range: LocalWavRange, rate: number, totalFrames: number) {
  if (!range || !Number.isFinite(range.startSeconds) || !Number.isFinite(range.durationSeconds) ||
      range.startSeconds < 0 || range.durationSeconds < MIN_LOCAL_SPEECH_SECONDS || range.durationSeconds > MAX_LOCAL_SPEECH_SECONDS)
    throw new Error('AUDIO_RANGE_INVALID');
  const firstFrame = Math.round(range.startSeconds * rate), frames = Math.round(range.durationSeconds * rate);
  if (!Number.isSafeInteger(firstFrame) || !Number.isSafeInteger(frames) || firstFrame + frames > totalFrames)
    throw new Error('AUDIO_RANGE_INVALID');
  return { firstFrame, frames };
}

/** Produce a self-contained PCM WAV for precisely the interval sent to transcription. */
export function selectLocalWavPreview(input: Uint8Array, range: LocalWavRange, signal: AbortSignal): Uint8Array {
  signal.throwIfAborted();
  if (!(input instanceof Uint8Array) || input.byteLength < 44 || input.byteLength > MAX_LOCAL_WAV_BYTES)
    throw new Error('AUDIO_INPUT_INVALID');
  // Snapshot before parsing, including when the caller supplies shared memory.
  const bytes = Uint8Array.from(input);
  try {
    const { channels, rate, alignment, dataStart, frames: totalFrames } = parseWav(bytes);
    const { firstFrame, frames } = selectFrames(range, rate, totalFrames);
    const length = frames * alignment, output = new Uint8Array(44 + length), view = new DataView(output.buffer);
    const writeId = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) output[offset + i] = value.charCodeAt(i); };
    writeId(0, 'RIFF'); view.setUint32(4, 36 + length, true); writeId(8, 'WAVE'); writeId(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * alignment, true); view.setUint16(32, alignment, true);
    view.setUint16(34, 16, true); writeId(36, 'data'); view.setUint32(40, length, true);
    const start = dataStart + firstFrame * alignment;
    output.set(bytes.subarray(start, start + length), 44);
    signal.throwIfAborted();
    return output;
  } finally { bytes.fill(0); }
}

/**
 * Decode little-endian, uncompressed PCM16 RIFF/WAVE into mono 16 kHz samples
 * for the local recognizer. Resampling uses a bounded windowed-sinc filter.
 * Unsupported codecs, extensible WAV and malformed chunks are rejected.
 * The caller owns and should clear the returned samples after transcription.
 */
export async function normalizeLocalWav(input: Uint8Array, signal: AbortSignal, range?: LocalWavRange): Promise<Float32Array> {
  signal.throwIfAborted();
  if (!(input instanceof Uint8Array) || input.byteLength < 44 || input.byteLength > MAX_LOCAL_WAV_BYTES)
    throw new Error('AUDIO_INPUT_INVALID');
  // Snapshot the bytes before yielding. A caller may otherwise mutate the header or samples.
  const bytes = Uint8Array.from(input);
  try {
  const { view, channels, rate, alignment, dataStart, frames: totalFrames } = parseWav(bytes);
  let firstFrame = 0, frames = totalFrames;
  if (range !== undefined) {
    ({ firstFrame, frames } = selectFrames(range, rate, totalFrames));
  }
  const duration = frames / rate;
  // The requested range is already duration-checked. At odd sample rates its
  // nearest frame can fall slightly below the minimum duration.
  if (range === undefined && (duration < MIN_LOCAL_SPEECH_SECONDS || duration > MAX_LOCAL_SPEECH_SECONDS)) throw new Error('AUDIO_DURATION_INVALID');
  const count = Math.max(1, Math.round(frames * LOCAL_SPEECH_SAMPLE_RATE / rate));
  const result = new Float32Array(count);
  const sample = (frame: number) => {
    const offset = dataStart + (firstFrame + frame) * alignment;
    const left = view.getInt16(offset, true);
    return (channels === 1 ? left : (left + view.getInt16(offset + 2, true)) / 2) / 32768;
  };
  const ratio = rate / LOCAL_SPEECH_SAMPLE_RATE, cutoff = Math.min(1, 1 / ratio) * 0.94, radius = 16;
  try {
    for (let i = 0; i < count; i++) {
      if ((i & 4095) === 0) {
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        signal.throwIfAborted();
      }
      if (rate === LOCAL_SPEECH_SAMPLE_RATE) { result[i] = sample(i); continue; }
      const center = i * ratio, first = Math.max(0, Math.ceil(center - radius)), last = Math.min(frames - 1, Math.floor(center + radius));
      let weighted = 0, total = 0;
      for (let j = first; j <= last; j++) {
        const distance = j - center, normalized = cutoff * distance, windowRatio = distance / radius;
        const sinc = Math.abs(normalized) < 1e-8 ? 1 : Math.sin(Math.PI * normalized) / (Math.PI * normalized);
        const weight = cutoff * sinc * (0.42 + 0.5 * Math.cos(Math.PI * windowRatio) + 0.08 * Math.cos(2 * Math.PI * windowRatio));
        weighted += sample(j) * weight; total += weight;
      }
      result[i] = total ? Math.max(-1, Math.min(1, weighted / total)) : 0;
    }
    signal.throwIfAborted();
    return result;
  } catch (error) {
    result.fill(0);
    throw error;
  }
  } finally { bytes.fill(0); }
}
