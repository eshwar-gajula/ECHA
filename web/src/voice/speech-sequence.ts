/** Admit only the next section of the currently playing, explicitly started sequence. */
export function nextSpeechSection(current: number | null, displayed: number, count: number): number | null {
  if (current === null || !Number.isSafeInteger(current) || current < 0 || current !== displayed ||
      !Number.isSafeInteger(count) || current >= count - 1) return null;
  return current + 1;
}

/** Resume only the same prepared section that the user explicitly paused. */
export function canResumeSpeechSequence(current: number | null, displayed: number, hasAudio: boolean, paused: boolean): boolean {
  return paused && hasAudio && current !== null && Number.isSafeInteger(current) && current >= 0 && current === displayed;
}
