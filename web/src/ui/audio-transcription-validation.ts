import { MAX_LOCAL_WAV_BYTES } from '../voice/local-wav';

export const MAX_IMPORTED_TRANSCRIPT = 100_000;

export function isLocalWavFile(file: Pick<File, 'name' | 'size' | 'type'>): boolean {
  const mediaType = file.type.toLowerCase().split(';', 1)[0]?.trim() ?? '';
  return /\.wav$/iu.test(file.name) && Number.isSafeInteger(file.size) && file.size >= 44 &&
    file.size <= MAX_LOCAL_WAV_BYTES &&
    ['', 'audio/wav', 'audio/wave', 'audio/x-wav', 'audio/vnd.wave', 'application/octet-stream'].includes(mediaType);
}

export function reviewedAudioTranscript(text: string): string | null {
  const value = text.trim();
  return value && value.length <= MAX_IMPORTED_TRANSCRIPT &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(value) ? value : null;
}
