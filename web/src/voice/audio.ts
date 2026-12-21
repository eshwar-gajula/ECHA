export const LOCAL_SPEECH_SAMPLE_RATE = 16_000;
export const MIN_LOCAL_SPEECH_SAMPLE_RATE = 8_000;
export const MAX_LOCAL_SPEECH_SAMPLE_RATE = 96_000;
export const MAX_LOCAL_SPEECH_SECONDS = 60;
export const MIN_LOCAL_SPEECH_SECONDS = 0.25;

export type LocalVoiceSegment = Readonly<{ startSample: number; endSample: number }>;

export type VoiceActivityOptions = Readonly<{
  frameMs?: number;
  minimumSpeechMs?: number;
  silenceHangoverMs?: number;
  paddingMs?: number;
  maxSegments?: number;
}>;

export type LocalSpeechSegmentation = Readonly<{ segments: LocalVoiceSegment[]; usedFallback: boolean }>;

/** Keeps a bounded full-recording fallback for quiet speech missed by the energy gate. */
export function segmentLocalSpeech(samples: Float32Array, sampleRate: number): LocalSpeechSegmentation {
  const segments = detectLocalVoiceActivity(samples, sampleRate);
  if (segments.length || samples.length < sampleRate * MIN_LOCAL_SPEECH_SECONDS) return { segments, usedFallback: false };
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  return peak >= 0.005
    ? { segments: [{ startSample: 0, endSample: samples.length }], usedFallback: true }
    : { segments: [], usedFallback: false };
}

/**
 * Detects bounded speech-like regions in already captured mono PCM. This is a
 * local energy gate, not a speaker or language classifier; browser capture also
 * requests the platform echo-cancellation and noise-suppression controls.
 */
export function detectLocalVoiceActivity(samples: Float32Array, sampleRate: number,
  options: VoiceActivityOptions = {}): LocalVoiceSegment[] {
  if (!(samples instanceof Float32Array) || !Number.isSafeInteger(sampleRate) ||
      sampleRate < MIN_LOCAL_SPEECH_SAMPLE_RATE || sampleRate > MAX_LOCAL_SPEECH_SAMPLE_RATE) throw new Error('INVALID_AUDIO');
  if (!samples.length || samples.length > sampleRate * 30) throw new Error('INVALID_AUDIO_LENGTH');
  for (const sample of samples) if (!Number.isFinite(sample)) throw new Error('INVALID_AUDIO');

  const frameMs = boundedInteger(options.frameMs ?? 20, 10, 40, 20);
  const minimumSpeechMs = boundedInteger(options.minimumSpeechMs ?? 250, 100, 1_000, 250);
  const silenceHangoverMs = boundedInteger(options.silenceHangoverMs ?? 700, 200, 2_000, 700);
  const paddingMs = boundedInteger(options.paddingMs ?? 120, 0, 500, 120);
  const maxSegments = boundedInteger(options.maxSegments ?? 32, 1, 64, 32);
  const frameSamples = Math.max(1, Math.round(sampleRate * frameMs / 1_000));
  const frameCount = Math.ceil(samples.length / frameSamples);
  const energies = new Float32Array(frameCount);
  let peak = 0;
  for (let frame = 0; frame < frameCount; frame++) {
    const start = frame * frameSamples;
    const end = Math.min(samples.length, start + frameSamples);
    let sum = 0;
    for (let index = start; index < end; index++) sum += samples[index]! * samples[index]!;
    const rms = Math.sqrt(sum / Math.max(1, end - start));
    energies[frame] = rms;
    peak = Math.max(peak, rms);
  }
  if (!peak) return [];

  const sorted = Array.from(energies).sort((left, right) => left - right);
  const noiseFloor = sorted[Math.floor((sorted.length - 1) * 0.15)] ?? 0;
  if (peak - noiseFloor < Math.max(0.003, peak * 0.08)) return [];
  const threshold = Math.min(peak * 0.6, Math.max(0.008, noiseFloor * 2.2, peak * 0.075));
  const releaseThreshold = threshold * 0.62;
  const minimumSpeechFrames = Math.max(1, Math.ceil(minimumSpeechMs / frameMs));
  const hangoverFrames = Math.max(1, Math.ceil(silenceHangoverMs / frameMs));
  const paddingFrames = Math.ceil(paddingMs / frameMs);
  const segments: LocalVoiceSegment[] = [];
  let candidateStart = -1;
  let activeStart = -1;
  let lastActiveFrame = -1;

  const finishSegment = (lastFrame: number) => {
    const startFrame = Math.max(0, candidateStart - paddingFrames);
    const endFrame = Math.min(frameCount, lastFrame + 1 + paddingFrames);
    const startSample = startFrame * frameSamples;
    const endSample = Math.min(samples.length, endFrame * frameSamples);
    if (endSample - startSample >= sampleRate * MIN_LOCAL_SPEECH_SECONDS) {
      const previous = segments.at(-1);
      // Preserve sentence context across ordinary speech and thinking pauses;
      // only split gaps long enough to create a useful independent utterance.
      if (previous && startSample - previous.endSample <= sampleRate * 6) {
        segments[segments.length - 1] = { startSample: previous.startSample, endSample };
      } else if (segments.length < maxSegments) segments.push({ startSample, endSample });
      else {
        const previousSegment = segments.at(-1)!;
        segments[segments.length - 1] = { startSample: previousSegment.startSample, endSample };
      }
    }
    candidateStart = -1;
    activeStart = -1;
    lastActiveFrame = -1;
  };

  for (let frame = 0; frame < frameCount; frame++) {
    const energy = energies[frame]!;
    if (energy >= threshold) {
      if (candidateStart < 0) candidateStart = frame;
      lastActiveFrame = frame;
      if (activeStart < 0 && frame - candidateStart + 1 >= minimumSpeechFrames) activeStart = candidateStart;
    } else if (activeStart >= 0 && energy >= releaseThreshold) {
      lastActiveFrame = frame;
    } else if (activeStart >= 0 && frame - lastActiveFrame >= hangoverFrames) {
      finishSegment(lastActiveFrame);
    } else if (activeStart < 0) {
      candidateStart = -1;
    }
  }
  if (activeStart >= 0) finishSegment(lastActiveFrame);
  return segments;
}

function boundedInteger(value: number, minimum: number, maximum: number, fallback: number): number {
  return Number.isFinite(value) ? Math.max(minimum, Math.min(maximum, Math.floor(value))) : fallback;
}

/**
 * Validate and resample an in-memory mono microphone buffer for Whisper.
 * This performs a windowed-sinc low-pass conversion to avoid aliasing when
 * reducing common device rates such as 44.1 or 48 kHz to Whisper's 16 kHz.
 */
export function resampleLocalSpeechAudio(samples: Float32Array, sampleRate: number): Float32Array {
  if (!(samples instanceof Float32Array) || !Number.isSafeInteger(sampleRate) ||
      sampleRate < MIN_LOCAL_SPEECH_SAMPLE_RATE || sampleRate > MAX_LOCAL_SPEECH_SAMPLE_RATE) {
    throw new Error('INVALID_AUDIO');
  }
  if (!samples.length || samples.length > sampleRate * MAX_LOCAL_SPEECH_SECONDS ||
      samples.length < sampleRate * MIN_LOCAL_SPEECH_SECONDS) {
    throw new Error('INVALID_AUDIO_LENGTH');
  }
  for (const sample of samples) if (!Number.isFinite(sample)) throw new Error('INVALID_AUDIO');
  if (sampleRate === LOCAL_SPEECH_SAMPLE_RATE) return samples.slice();

  const outputLength = Math.max(1, Math.round(samples.length * LOCAL_SPEECH_SAMPLE_RATE / sampleRate));
  const result = new Float32Array(outputLength);
  const ratio = sampleRate / LOCAL_SPEECH_SAMPLE_RATE;
  const cutoff = Math.min(1, LOCAL_SPEECH_SAMPLE_RATE / sampleRate) * 0.94;
  // Scale the input-domain filter with the decimation ratio so its transition
  // band stays comparable at 44.1, 48 and 96 kHz. A bounded polyphase table
  // avoids evaluating trigonometric functions for every output sample.
  const radius = Math.ceil(16 * Math.max(1, ratio));
  const phaseCount = 256;
  const taps = radius * 2 + 1;
  const coefficients = new Float32Array(phaseCount * taps);
  for (let phase = 0; phase < phaseCount; phase++) {
    const fraction = phase / phaseCount;
    for (let tap = 0; tap < taps; tap++) {
      const distance = tap - radius - fraction;
      if (Math.abs(distance) > radius) continue;
      const normalized = cutoff * distance;
      const sinc = Math.abs(normalized) < 1e-8 ? 1 : Math.sin(Math.PI * normalized) / (Math.PI * normalized);
      const windowRatio = distance / radius;
      const window = 0.42 + 0.5 * Math.cos(Math.PI * windowRatio) + 0.08 * Math.cos(2 * Math.PI * windowRatio);
      coefficients[phase * taps + tap] = cutoff * sinc * window;
    }
  }
  for (let outputIndex = 0; outputIndex < outputLength; outputIndex++) {
    const center = outputIndex * ratio;
    let base = Math.floor(center);
    let phase = Math.round((center - base) * phaseCount);
    if (phase === phaseCount) { base++; phase = 0; }
    const first = Math.max(0, base - radius);
    const last = Math.min(samples.length - 1, base + radius);
    let weighted = 0;
    let weightTotal = 0;
    for (let inputIndex = first; inputIndex <= last; inputIndex++) {
      const weight = coefficients[phase * taps + inputIndex - base + radius]!;
      weighted += Math.max(-1, Math.min(1, samples[inputIndex]!)) * weight;
      weightTotal += weight;
    }
    result[outputIndex] = weightTotal ? weighted / weightTotal : 0;
  }
  return result;
}
