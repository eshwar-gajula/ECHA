export type SpeechRepeatRange = Readonly<{ start: number; end: number }>;

/** Validate a user-selected playback interval against the loaded media duration. */
export function speechRepeatRange(start: string, end: string, duration: number): SpeechRepeatRange | null {
  const decimal = /^(?:0|[1-9][0-9]{0,5})(?:\.[0-9]{1,3})?$/u;
  if (!decimal.test(start) || !decimal.test(end) || !Number.isFinite(duration) || duration <= 0) return null;
  const first = Number(start), last = Number(end);
  return last <= duration && Math.round(last * 1000) - Math.round(first * 1000) >= 250 ? { start: first, end: last } : null;
}

/** Native controls may seek outside the selected interval. Resume at its start. */
export function repeatSeekTarget(time: number, range: SpeechRepeatRange): number | null {
  return !Number.isFinite(time) || time < range.start || time >= range.end ? range.start : null;
}
