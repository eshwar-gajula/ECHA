import { MAX_LOCAL_WAV_BYTES, type LocalWavRange } from '../voice/local-wav';

export const MAX_IMPORTED_TRANSCRIPT = 100_000;

/** Decimal seconds accepted by the interval controls, at millisecond precision. */
export function audioImportRange(start: string, duration: string): LocalWavRange | null {
  const decimal = /^(?:0|[1-9][0-9]{0,5})(?:\.[0-9]{1,3})?$/u;
  if (!decimal.test(start) || !decimal.test(duration)) return null;
  const startSeconds = Number(start), durationSeconds = Number(duration);
  return startSeconds <= 86_400 && durationSeconds >= 0.25 && durationSeconds <= 60
    ? { startSeconds, durationSeconds } : null;
}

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

/** Build a UTF-8 export from the exact reviewed text, rejecting malformed Unicode. */
export function audioTranscriptExport(text: string): Blob | null {
  const reviewed = reviewedAudioTranscript(text);
  if (!reviewed || /[\uD800-\uDFFF]/u.test(reviewed)) return null;
  return new Blob([reviewed], { type: 'text/plain;charset=utf-8' });
}
