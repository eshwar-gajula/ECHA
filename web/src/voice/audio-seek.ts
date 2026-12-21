/** Clamp a local audio seek to the loaded media duration. */
export function audioSeekTime(value: number, duration: number): number | null {
  if (!Number.isFinite(value) || !Number.isFinite(duration) || duration <= 0) return null;
  return Math.max(0, Math.min(duration, value));
}

/** Parse a user-entered position at millisecond precision. */
export function audioSeekPosition(value: string, duration: number): number | null {
  if (!/^(?:0|[1-9][0-9]{0,5})(?:\.[0-9]{1,3})?$/u.test(value)) return null;
  const time = Number(value), bounded = audioSeekTime(time, duration);
  return bounded === time ? time : null;
}
