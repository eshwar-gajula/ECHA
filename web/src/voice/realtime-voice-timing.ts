/** Browser-observed timings for a single consented session. No audio or text is retained. */
export function createRealtimeVoiceTiming(now: () => number = () => performance.now()) {
  const requested = now();
  let listening: number | null = null, firstPlayback: number | null = null;
  let interrupt: number | null = null, interruptMs: number | null = null;
  let speakingItem: string | null = null, stoppedItem: string | null = null;
  let stoppedAt: number | null = null, response: string | null = null, turnMs: number | null = null;
  let playingId: string | null = null, interruptedId: string | null = null, latestResponse: string | null = null;
  const seenItems = new Set<string>(), seenResponses = new Set<string>();
  const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(value);
  const remember = (set: Set<string>, value: string) => {
    set.add(value);
    if (set.size > 40) set.delete(set.values().next().value!);
  };
  const elapsed = (from: number | null, to: number | null) =>
    from === null || to === null || to < from ? null : Math.round(to - from);
  return {
    listening() { listening ??= now(); },
    interruptRequested() { interrupt = playingId === null ? null : now(); interruptedId = playingId; interruptMs = null; },
    /** Measure observed event intervals only. A response is paired with the latest
     * completed speech turn when it is created, never with an overlapping turn. */
    ingest(event: unknown) {
      if (!event || typeof event !== 'object' || Array.isArray(event)) return;
      const data = event as Record<string, unknown>;
      if (data.type === 'input_audio_buffer.speech_started' && id(data.item_id) && !seenItems.has(data.item_id)) {
        remember(seenItems, data.item_id);
        speakingItem = data.item_id; stoppedItem = null; stoppedAt = null; response = null;
      } else if (data.type === 'input_audio_buffer.speech_stopped' && id(data.item_id) && data.item_id === speakingItem) {
        speakingItem = null; stoppedItem = data.item_id; stoppedAt = now();
      } else if (data.type === 'response.created' && data.response && typeof data.response === 'object' &&
          'id' in data.response && id(data.response.id) && !seenResponses.has(data.response.id)) {
        remember(seenResponses, data.response.id);
        latestResponse = data.response.id;
        if (stoppedItem !== null && stoppedAt !== null && speakingItem === null && response === null) response = data.response.id;
        else if (response !== null && response !== data.response.id) { stoppedItem = null; stoppedAt = null; response = null; }
      } else if (data.type === 'output_audio_buffer.started' && id(data.response_id) && data.response_id === latestResponse) {
        firstPlayback ??= now(); playingId = data.response_id;
        if (response === data.response_id && stoppedAt !== null) {
          turnMs = elapsed(stoppedAt, now());
          stoppedItem = null; stoppedAt = null; response = null;
        }
      } else if ((data.type === 'output_audio_buffer.stopped' || data.type === 'output_audio_buffer.cleared') && id(data.response_id)) {
        if (data.response_id === interruptedId && interrupt !== null) {
          interruptMs = elapsed(interrupt, now()); interrupt = null; interruptedId = null;
        }
        if (data.response_id === playingId) playingId = null;
        if (data.type === 'output_audio_buffer.cleared' && data.response_id === response) {
          stoppedItem = null; stoppedAt = null; response = null;
        }
      } else if ((data.type === 'response.done' && data.response && typeof data.response === 'object' &&
          'id' in data.response && data.response.id === response && 'status' in data.response &&
          ['cancelled', 'failed', 'incomplete'].includes(String(data.response.status)))) {
        if (latestResponse === response) latestResponse = null;
        stoppedItem = null; stoppedAt = null; response = null;
      }
    },
    snapshot() { return { requestToListeningMs: elapsed(requested, listening), requestToPlaybackMs: elapsed(requested, firstPlayback),
      interruptAcknowledgmentMs: interruptMs, speechStopToPlaybackMs: turnMs }; }
  };
}
