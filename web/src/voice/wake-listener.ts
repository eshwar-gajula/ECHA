import { beginMicrophoneCapture, type LiveSpeechSegment, type MicrophoneCaptureSession, type BeginMicrophoneCaptureOptions } from '../ui/local-microphone-capture';
import { createLocalSpeechRecognizer, type LocalSpeechRecognizer } from './local-speech';
import { localSpeechPlayback } from './speech-playback';

export const WAKE_LISTEN_MS = 25_000;
export const WAKE_FOLLOWUP_MS = 15_000;
const FOLLOWUP_TRANSCRIPTION_TIMEOUT_MS = 60_000;
export type WakeListenerState = 'idle' | 'requesting' | 'listening' | 'checking' | 'detected' | 'follow-up' | 'transcribing' | 'ready' | 'expired' | 'error';

/** Match a standalone wake phrase. Commands and unrelated speech are never dispatched. */
export function isEchaWakePhrase(text: string): boolean {
  return /^\s*hey[\s,]+echa[\s.!?,]*$/iu.test(text.normalize('NFKC'));
}

type Dependencies = {
  capture(options: BeginMicrophoneCaptureOptions): Promise<MicrophoneCaptureSession>;
  recognizer(): LocalSpeechRecognizer;
  beginCapture(owner: object): boolean;
  endCapture(owner: object): void;
};

/** One explicitly started, bounded session. No background restart or audio persistence. */
export function createWakeListener(options: {
  apiToken: string;
  onState(state: WakeListenerState, message?: string): void;
  onWake(): void;
  /** Opt in per start. The follow-up is returned for review and is never sent. */
  onTranscript?: (text: string) => void;
  dependencies?: Partial<Dependencies>;
}) {
  const dependencies: Dependencies = {
    capture: beginMicrophoneCapture,
    recognizer: () => createLocalSpeechRecognizer({ apiToken: options.apiToken }),
    beginCapture: owner => localSpeechPlayback.beginCapture(owner),
    endCapture: owner => localSpeechPlayback.endCapture(owner),
    ...options.dependencies
  };
  type Session = {
    controller: AbortController;
    capture: MicrophoneCaptureSession | null;
    recognizer: LocalSpeechRecognizer | null;
    queued: LiveSpeechSegment | null;
    inFlight: LiveSpeechSegment | null;
    running: boolean;
    timer: ReturnType<typeof setTimeout> | null;
    phase: 'wake' | 'follow-up';
    finishing: boolean;
    followUp: boolean;
    deviceId?: string;
  };
  let active: Session | null = null;
  let disposed = false;
  let stopGeneration = 0;
  function notify(state: WakeListenerState, message?: string) {
    try { options.onState(state, message); } catch { /* Observers cannot interrupt cleanup. */ }
  }
  function finish(session: Session, state: WakeListenerState, message?: string) {
    if (active !== session) return;
    active = null;
    if (session.timer !== null) clearTimeout(session.timer);
    session.controller.abort();
    session.capture?.cancel();
    session.recognizer?.dispose();
    session.queued?.samples.fill(0);
    session.inFlight?.samples.fill(0);
    session.queued = null;
    dependencies.endCapture(session);
    notify(state, message);
  }
  function enqueue(session: Session, segment: LiveSpeechSegment) {
    if (active !== session || session.controller.signal.aborted) { segment.samples.fill(0); return; }
    if (session.phase === 'follow-up') {
      segment.samples.fill(0);
      if (session.capture && !session.finishing) void finishFollowUp(session);
      return;
    }
    session.queued?.samples.fill(0);
    session.queued = segment;
    if (session.running) return;
    session.running = true;
    void (async () => {
      try {
        while (active === session && session.queued) {
          const next = session.queued; session.queued = null;
          session.inFlight = next;
          try {
            notify('checking');
            session.recognizer ??= dependencies.recognizer();
            const result = await session.recognizer.transcribeAudio(next.samples, next.sampleRate, session.controller.signal);
            if (active !== session) return;
            if (isEchaWakePhrase(result.text)) {
              const generation = stopGeneration;
              finish(session, 'detected');
              try { options.onWake(); } catch { /* A UI callback cannot restart capture. */ }
              if (session.followUp && !disposed && stopGeneration === generation) void startFollowUp(session.deviceId);
              return;
            }
            notify('listening');
          } finally { next.samples.fill(0); session.inFlight = null; }
        }
      } catch {
        if (active === session) finish(session, 'error', 'Local speech recognition failed. Listening stopped.');
      } finally { session.running = false; }
    })();
  }
  // Capture ownership is released by finish before the next device request.
  async function startFollowUp(deviceId?: string) {
    if (disposed || active || !options.onTranscript) return;
    const session: Session = { controller: new AbortController(), capture: null, recognizer: null, queued: null,
      inFlight: null, running: false, timer: null, phase: 'follow-up', finishing: false, followUp: false };
    if (!dependencies.beginCapture(session)) { notify('error', 'Another voice capture is active.'); return; }
    active = session;
    session.timer = setTimeout(() => finish(session, 'expired', 'No follow-up was captured.'), WAKE_FOLLOWUP_MS);
    notify('requesting');
    try {
      const capture = await dependencies.capture({ signal: session.controller.signal, deviceId, maxDurationMs: WAKE_FOLLOWUP_MS,
        onLiveSpeechSegment: segment => enqueue(session, segment),
        onLiveSpeechUnavailable: () => { if (!session.finishing) finish(session, 'error', 'Speech detection is unavailable. Follow-up stopped.'); },
        onFailure: () => finish(session, 'error', 'Microphone capture failed. Follow-up stopped.') });
      if (active !== session) { capture.cancel(); return; }
      session.capture = capture;
      notify('follow-up', 'Speak your message now. It will be added to the draft for review.');
    } catch {
      if (active === session) finish(session, 'error', 'Microphone permission or capture failed.');
    }
  }
  async function finishFollowUp(session: Session) {
    if (active !== session || !session.capture || session.finishing) return;
    session.finishing = true;
    if (session.timer !== null) clearTimeout(session.timer);
    notify('transcribing');
    session.timer = setTimeout(() => finish(session, 'error', 'Local follow-up transcription timed out.'), FOLLOWUP_TRANSCRIPTION_TIMEOUT_MS);
    let samples: Float32Array | undefined;
    try {
      const audio = await session.capture.stop();
      samples = audio.samples;
      session.capture = null;
      if (active !== session) return;
      dependencies.endCapture(session);
      session.recognizer = dependencies.recognizer();
      const result = await session.recognizer.transcribeAudio(samples, audio.sampleRate, session.controller.signal);
      if (active !== session) return;
      const text = result.text.trim();
      finish(session, text ? 'ready' : 'expired', text ? 'Follow-up added to the draft for review.' : 'No speech was detected.');
      if (text) { try { options.onTranscript?.(text); } catch { /* UI cannot restart capture. */ } }
    } catch {
      if (active === session) finish(session, 'error', 'Local follow-up transcription failed.');
    } finally { samples?.fill(0); }
  }
  return {
    async start(followUp = false, deviceId?: string) {
      if (disposed || active) return;
      const session: Session = { controller: new AbortController(), capture: null, recognizer: null, queued: null, inFlight: null, running: false, timer: null,
        phase: 'wake', finishing: false, followUp: followUp && !!options.onTranscript, deviceId };
      if (!dependencies.beginCapture(session)) { notify('error', 'Another voice capture is active.'); return; }
      active = session;
      session.timer = setTimeout(() => finish(session, 'expired', 'Listening ended after 25 seconds.'), WAKE_LISTEN_MS);
      notify('requesting');
      try {
        const capture = await dependencies.capture({ signal: session.controller.signal, deviceId, maxDurationMs: 30_000,
          onLiveSpeechSegment: segment => enqueue(session, segment),
          onLiveSpeechUnavailable: () => finish(session, 'error', 'Local speech detection is unavailable. Listening stopped.'),
          onFailure: () => finish(session, 'error', 'Microphone capture failed. Listening stopped.') });
        if (active !== session) { capture.cancel(); return; }
        session.capture = capture;
        if (!session.running) notify('listening');
      } catch (error) {
        if (active === session) finish(session, 'error', error instanceof Error ? error.message : 'Microphone permission or capture failed.');
      }
    },
    stop() { stopGeneration++; if (active) finish(active, 'idle', 'Listening stopped.'); },
    dispose() { disposed = true; stopGeneration++; if (active) finish(active, 'idle'); }
  };
}
