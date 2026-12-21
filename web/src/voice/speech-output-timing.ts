/** Local, per-generation timing. No answer text or audio is retained. */
export function createSpeechOutputTiming(now: () => number = () => performance.now()) {
  const started = now();
  let ready: number | null = null;
  let played: number | null = null;
  const elapsed = (end: number | null) => end === null || end < started ? null : Math.round(end - started);
  return {
    ready() { ready ??= now(); },
    played() { if (ready !== null) played ??= now(); },
    snapshot() { return { generationMs: elapsed(ready), requestToPlaybackMs: elapsed(played) }; }
  };
}
