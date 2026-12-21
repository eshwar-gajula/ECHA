import { resampleLocalSpeechAudio } from './audio';

/** Keep both transferred and resampled microphone PCM within one bounded lifetime. */
export async function withTranscriptionAudio<T>(buffer: ArrayBuffer, sampleRate: number,
  transcribe: (audio: Float32Array) => Promise<T>): Promise<T> {
  const raw = new Float32Array(buffer);
  let audio: Float32Array | undefined;
  try {
    audio = resampleLocalSpeechAudio(raw, sampleRate);
    raw.fill(0);
    return await transcribe(audio);
  } finally {
    raw.fill(0);
    audio?.fill(0);
  }
}
