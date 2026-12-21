/** In-memory UI timings for one explicit voice turn. No audio or transcript is retained. */
export function createVoiceTurnTiming(now: () => number = () => performance.now()) {
  const started = now();
  let speech: number | null = null, preview: number | null = null, stopped: number | null = null, finished: number | null = null;
  const elapsed = (from: number | null, to: number | null) => from === null || to === null || to < from ? null : Math.round(to - from);
  return {
    speechStarted() { speech ??= now(); },
    previewReady() { preview ??= now(); },
    stopped() { stopped ??= now(); },
    finished() { finished ??= now(); },
    snapshot() {
      return { captureToSpeechMs: elapsed(started, speech), speechToPreviewMs: elapsed(speech, preview), stopToTranscriptMs: elapsed(stopped, finished) };
    },
  };
}
