import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { LoaderCircle, Mic, Square, X } from 'lucide-react';
import { segmentLocalSpeech } from '../voice/audio';
import { createLocalSpeechRecognizer, type LocalSpeechProgress, type LocalSpeechRecognizer } from '../voice/local-speech';
import { beginMicrophoneCapture, MicrophoneCaptureError, type LiveSpeechSegment, type MicrophoneCaptureSession } from './local-microphone-capture';
import { localSpeechPlayback } from '../voice/speech-playback';
import { createSpokenTurnBoundary } from '../voice/spoken-turn-boundary';
import { listLocalMicrophones, microphoneChoiceValue, parseMicrophoneChoice, reconcileMicrophoneSelection, type LocalMicrophone } from '../voice/microphone-devices';
import { createVoiceTurnTiming } from '../voice/voice-turn-timing';

type VoiceState = 'idle' | 'requesting' | 'recording' | 'transcribing' | 'ready' | 'error';

type ActiveVoiceSession = {
  id: number;
  controller: AbortController;
  capture: MicrophoneCaptureSession | null;
  recognizer: LocalSpeechRecognizer | null;
  samples: Float32Array | null;
  liveQueue: LiveSpeechSegment[];
  liveRunner: Promise<void> | null;
  liveTranscript: string[];
  finishing: boolean;
  droppedLiveSegments: number;
  allowBargeIn: boolean;
  liveUnavailable: boolean;
  turnBoundary: ReturnType<typeof createSpokenTurnBoundary>;
  transcriptionDeadline: ReturnType<typeof setTimeout> | null;
  timing: ReturnType<typeof createVoiceTurnTiming>;
};

// Bound the complete turn as well as each individual Whisper request.
const MAX_TURN_TRANSCRIPTION_MS = 300_000;

export type PushToTalkProps = {
  disabled?: boolean;
  apiToken: string;
  onTranscript: (transcript: string) => void;
};

function progressLabel(progress: LocalSpeechProgress): string {
  switch (progress.stage) {
    case 'model-loading': return 'Preparing the local speech model…';
    case 'model-downloading': return 'Downloading speech model weights; microphone audio stays on this device…';
    case 'model-progress': {
      if (progress.loaded !== undefined && progress.total && progress.total > 0) {
        const percent = Math.max(0, Math.min(100, Math.round(progress.loaded / progress.total * 100)));
        return `Loading local speech model · ${percent}%`;
      }
      return 'Loading local speech model…';
    }
    case 'model-ready': return 'Local speech model ready…';
    case 'transcribing': return 'Transcribing on this device…';
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof MicrophoneCaptureError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Local voice input failed. No audio was sent.';
}

export function PushToTalk({ disabled = false, apiToken, onTranscript }: PushToTalkProps) {
  const speechPlaying = useSyncExternalStore(localSpeechPlayback.subscribe, localSpeechPlayback.getSnapshot, () => false);
  const [state, setState] = useState<VoiceState>('idle');
  const [status, setStatus] = useState('');
  const [microphones, setMicrophones] = useState<LocalMicrophone[]>([]);
  const [microphoneId, setMicrophoneId] = useState('');
  const [needsMicrophoneSelection, setNeedsMicrophoneSelection] = useState(false);
  const [deviceStatus, setDeviceStatus] = useState('');
  const [bargeIn, setBargeIn] = useState(false);
  const [endAfterSpeech, setEndAfterSpeech] = useState(false);
  const [speechPauseMs, setSpeechPauseMs] = useState(1_000);
  const [audioLevels, setAudioLevels] = useState<number[]>([]);
  const [turnTiming, setTurnTiming] = useState<ReturnType<ReturnType<typeof createVoiceTurnTiming>['snapshot']> | null>(null);
  const deviceRequest = useRef(0);
  const selectedMicrophoneRef = useRef(microphoneId);
  selectedMicrophoneRef.current = microphoneId;
  const deviceSettingsRef = useRef<HTMLDetailsElement>(null);
  const activeRef = useRef<ActiveVoiceSession | null>(null);
  const sequenceRef = useRef(0);
  const mountedRef = useRef(true);

  function setForSession(session: ActiveVoiceSession, nextState: VoiceState, nextStatus: string) {
    if (!mountedRef.current || activeRef.current !== session || session.controller.signal.aborted) return;
    setState(nextState);
    setStatus(nextStatus);
  }

  function liveStatus(session: ActiveVoiceSession, activity = '') {
    const transcript = session.liveTranscript.join(' ').replace(/\s+/g, ' ').trim();
    if (!transcript) return activity ? `Recording locally · ${activity}` : 'Recording locally. Select Stop when you are ready to transcribe.';
    const preview = transcript.length > 260 ? `…${transcript.slice(-260)}` : transcript;
    const skipped = session.droppedLiveSegments > 0 ? ' · older preview skipped' : '';
    const progress = activity ? ` · ${activity}` : '';
    return `Live transcript preview: ${preview}${skipped}${progress}`;
  }

  function discard(session: ActiveVoiceSession, message = '') {
    if (activeRef.current !== session) return;
    session.turnBoundary.dispose();
    if (session.transcriptionDeadline !== null) clearTimeout(session.transcriptionDeadline);
    session.transcriptionDeadline = null;
    localSpeechPlayback.endCapture(session);
    activeRef.current = null;
    session.controller.abort();
    session.capture?.cancel();
    session.capture = null;
    for (const segment of session.liveQueue.splice(0)) segment.samples.fill(0);
    session.recognizer?.cancel();
    session.recognizer?.dispose();
    session.recognizer = null;
    session.samples?.fill(0);
    session.samples = null;
    if (mountedRef.current) {
      setAudioLevels([]);
      setState(message ? 'error' : 'idle');
      setStatus(message);
    }
  }

  function startLiveDrain(session: ActiveVoiceSession) {
    if (session.liveRunner || session.finishing || activeRef.current !== session) return;
    const runner = (async () => {
      while (session.liveQueue.length && !session.finishing && activeRef.current === session && !session.controller.signal.aborted) {
        const segment = session.liveQueue.shift()!;
        try {
          session.recognizer ??= createLocalSpeechRecognizer({ apiToken,
            onProgress: progress => {
              if (activeRef.current === session && !session.finishing) {
                setForSession(session, 'recording', liveStatus(session, progressLabel(progress)));
              }
            } });
          const result = await session.recognizer.transcribeAudio(segment.samples, segment.sampleRate, session.controller.signal);
          if (activeRef.current !== session || session.finishing || session.controller.signal.aborted) continue;
          const transcript = result.text.trim();
          if (!transcript) continue;
          session.timing.previewReady();
          session.liveTranscript.push(transcript);
          setForSession(session, 'recording', liveStatus(session));
        } catch (error) {
          if (activeRef.current === session && !session.finishing && !session.controller.signal.aborted && !(error instanceof Error && error.name === 'AbortError')) {
            const fallback = 'Live preview is unavailable; the complete recording will still be transcribed locally when you stop.';
            setForSession(session, 'recording', liveStatus(session, fallback));
          }
        } finally {
          segment.samples.fill(0);
        }
      }
    })();
    session.liveRunner = runner;
    const resumeQueue = () => {
      if (session.liveRunner !== runner) return;
      session.liveRunner = null;
      if (session.liveQueue.length && !session.finishing && activeRef.current === session) startLiveDrain(session);
    };
    void runner.then(resumeQueue, resumeQueue);
  }

  function enqueueLiveSegment(session: ActiveVoiceSession, segment: LiveSpeechSegment) {
    if (activeRef.current !== session || session.finishing || session.controller.signal.aborted) {
      segment.samples.fill(0);
      return;
    }
    if (session.liveQueue.length >= 1) {
      const superseded = session.liveQueue.shift();
      superseded?.samples.fill(0);
      session.droppedLiveSegments++;
    }
    session.liveQueue.push(segment);
    startLiveDrain(session);
  }

  async function start() {
    if (disabled || activeRef.current) return;
    if (needsMicrophoneSelection) {
      setState('error'); setStatus('The selected microphone was removed. Choose an input before recording.');
      if (deviceSettingsRef.current) deviceSettingsRef.current.open = true;
      document.getElementById('voice-microphone')?.focus();
      return;
    }
    setTurnTiming(null);
    const session: ActiveVoiceSession = {
      id: ++sequenceRef.current,
      controller: new AbortController(),
      capture: null,
      recognizer: null,
      samples: null,
      liveQueue: [],
      liveRunner: null,
      liveTranscript: [],
      finishing: false,
      droppedLiveSegments: 0,
      allowBargeIn: bargeIn,
      liveUnavailable: false,
      turnBoundary: createSpokenTurnBoundary(endAfterSpeech),
      transcriptionDeadline: null,
      timing: createVoiceTurnTiming()
    };
    if (!localSpeechPlayback.beginCapture(session, { keepPlaying: session.allowBargeIn })) {
      setState('error');
      setStatus('Another voice capture is active. Stop it before starting push to talk.');
      return;
    }
    activeRef.current = session;
    setState('requesting');
    setStatus('Requesting microphone permission…');
    try {
      const capture = await beginMicrophoneCapture({
        signal: session.controller.signal,
        ...(microphoneId ? { deviceId: microphoneId } : {}),
        ...(endAfterSpeech ? { speechPauseMs } : {}),
        onAudioLevel: level => {
          if (activeRef.current === session && !session.finishing && !session.controller.signal.aborted) {
            setAudioLevels(current => [...current.slice(-15), level]);
          }
        },
        onEchoCancellation: enabled => {
          if (activeRef.current !== session || session.controller.signal.aborted) return;
          if (!enabled && session.allowBargeIn) {
            session.allowBargeIn = false;
            localSpeechPlayback.beginCapture(session);
          }
        },
        onSpeechStart: () => {
          if (activeRef.current === session && !session.finishing) {
            session.timing.speechStarted();
            session.turnBoundary.speechStarted();
            if (session.allowBargeIn) localSpeechPlayback.interrupt();
            const activity = 'Speech detected. Preparing a local preview…';
            setForSession(session, 'recording', liveStatus(session, activity));
          }
        },
        onLiveSpeechSegment: segment => {
          if (activeRef.current === session && !session.finishing && session.capture &&
              !session.controller.signal.aborted && session.turnBoundary.segmentEnded()) {
            // The full recording contains this segment. Release the preview
            // copy and stop the microphone before final local transcription.
            segment.samples.fill(0);
            void stopAndTranscribe();
          } else enqueueLiveSegment(session, segment);
        },
        onLiveSpeechUnavailable: () => {
          if (activeRef.current === session && !session.finishing) {
            session.liveUnavailable = true;
            session.turnBoundary.dispose();
            if (session.allowBargeIn) {
              session.allowBargeIn = false;
              localSpeechPlayback.beginCapture(session);
            }
            const activity = 'Live preview is unavailable; the complete recording will still be transcribed locally when you stop.';
            if (session.capture) setForSession(session, 'recording', liveStatus(session, activity));
          }
        },
        onFailure: failure => {
          if (activeRef.current !== session || failure.code === 'CANCELLED') return;
          if (failure.code === 'DEVICE_DISCONNECTED' && selectedMicrophoneRef.current) {
            setMicrophoneId(''); setNeedsMicrophoneSelection(true);
            setDeviceStatus('The selected microphone disconnected. Choose an input before recording.');
          }
          discard(session, failure.message);
        }
      });
      if (activeRef.current !== session || session.controller.signal.aborted) {
        capture.cancel();
        return;
      }
      session.capture = capture;
      setForSession(session, 'recording', session.liveUnavailable
        ? liveStatus(session, 'Live preview is unavailable; the complete recording will still be transcribed locally when you stop.')
        : 'Recording locally. Select Stop when you are ready to transcribe.');
    } catch (error) {
      if (activeRef.current !== session || session.controller.signal.aborted) return;
      localSpeechPlayback.endCapture(session);
      activeRef.current = null;
      if (error instanceof MicrophoneCaptureError && error.code === 'DEVICE_UNAVAILABLE' && selectedMicrophoneRef.current) {
        setMicrophoneId(''); setNeedsMicrophoneSelection(true);
        setDeviceStatus('The selected microphone is unavailable. Choose an input before recording.');
      }
      setState('error');
      setStatus(errorMessage(error));
    }
  }

  async function stopAndTranscribe() {
    const session = activeRef.current;
    if (!session?.capture || session.controller.signal.aborted) return;
    const capture = session.capture;
    session.timing.stopped();
    session.finishing = true;
    session.transcriptionDeadline = setTimeout(() => {
      discard(session, 'Local transcription exceeded the five-minute limit. The recording was discarded. Try a shorter recording.');
    }, MAX_TURN_TRANSCRIPTION_MS);
    session.turnBoundary.dispose();
    setAudioLevels([]);
    for (const segment of session.liveQueue.splice(0)) segment.samples.fill(0);
    // Stop can arrive while local Whisper is processing a segment. Terminate that
    // worker request and wait for its abort path before reusing the recognizer for
    // the final, context-preserving full recording transcription.
    session.recognizer?.cancel();
    setForSession(session, 'transcribing', 'Stopping microphone and preparing local transcription…');
    try {
      // Stop physical capture before waiting for any in-flight preview work.
      const audio = await capture.stop();
      session.capture = null;
      session.samples = audio.samples;
      localSpeechPlayback.endCapture(session);
      await session.liveRunner?.catch(() => {});
      session.recognizer?.dispose();
      session.recognizer = null;
      if (activeRef.current !== session || session.controller.signal.aborted) {
        audio.samples.fill(0);
        return;
      }
      const { segments: speechSegments, usedFallback } = segmentLocalSpeech(audio.samples, audio.sampleRate);
      if (usedFallback) setForSession(session, 'transcribing', 'Voice boundaries were unclear. Checking the short recording locally…');
      if (!speechSegments.length) {
        activeRef.current = null;
        setState('ready');
        setStatus('No speech was detected. The recording was discarded.');
        return;
      }
      session.recognizer = createLocalSpeechRecognizer({ apiToken,
        onProgress: progress => setForSession(session, 'transcribing', progressLabel(progress)) });
      const partialTranscripts: string[] = [];
      for (const [index, segment] of speechSegments.entries()) {
        if (activeRef.current !== session || session.controller.signal.aborted) return;
        const segmentSamples = audio.samples.slice(segment.startSample, segment.endSample);
        try {
          const result = await session.recognizer.transcribeAudio(segmentSamples, audio.sampleRate, session.controller.signal);
          if (activeRef.current !== session || session.controller.signal.aborted) return;
          const text = result.text.trim();
          if (!text) continue;
          partialTranscripts.push(text);
          const partial = partialTranscripts.join(' ').replace(/\s+/g, ' ').trim();
          const preview = partial.length > 280 ? `…${partial.slice(-280)}` : partial;
          setForSession(session, 'transcribing', `Partial transcript ${index + 1} of ${speechSegments.length}: ${preview}`);
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          await new Promise<void>(resolve => globalThis.setTimeout(resolve, 180));
        } finally { segmentSamples.fill(0); }
      }
      if (activeRef.current !== session || session.controller.signal.aborted) return;
      const transcript = partialTranscripts.join(' ').replace(/\s+/g, ' ').trim();
      if (!transcript) {
        activeRef.current = null;
        setState('ready');
        setStatus('No speech was detected. The recording was discarded.');
        return;
      }
      onTranscript(transcript);
      session.timing.finished();
      setTurnTiming(session.timing.snapshot());
      activeRef.current = null;
      setState('ready');
      setStatus('Transcript added to your message. Review it before sending; audio was discarded.');
    } catch (error) {
      if (activeRef.current !== session || session.controller.signal.aborted) return;
      activeRef.current = null;
      setState('error');
      setStatus(errorMessage(error));
    } finally {
      if (session.transcriptionDeadline !== null) clearTimeout(session.transcriptionDeadline);
      session.transcriptionDeadline = null;
      localSpeechPlayback.endCapture(session);
      session.samples?.fill(0);
      session.samples = null;
      session.recognizer?.dispose();
      session.recognizer = null;
      session.capture?.cancel();
      session.capture = null;
    }
  }

  function cancel() {
    const session = activeRef.current;
    if (session) discard(session, 'Voice input cancelled. The recording was discarded.');
    else {
      setState('idle');
      setStatus('');
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    const cancelWhenHidden = () => {
      if (document.visibilityState !== 'visible') { cancel(); setTurnTiming(null); }
    };
    const pageHide = () => { cancel(); setTurnTiming(null); };
    window.addEventListener('pagehide', pageHide);
    document.addEventListener('visibilitychange', cancelWhenHidden);
    return () => {
      mountedRef.current = false;
      deviceRequest.current++;
      window.removeEventListener('pagehide', pageHide);
      document.removeEventListener('visibilitychange', cancelWhenHidden);
      const session = activeRef.current;
      if (session) discard(session);
    };
  }, []);

  useEffect(() => {
    const devices = navigator.mediaDevices;
    if (!devices?.addEventListener) return;
    const onDeviceChange = () => {
      if (deviceSettingsRef.current?.open || selectedMicrophoneRef.current) void refreshMicrophones();
    };
    devices.addEventListener('devicechange', onDeviceChange);
    return () => devices.removeEventListener('devicechange', onDeviceChange);
  }, []);

  useEffect(() => {
    if (disabled && activeRef.current) discard(activeRef.current);
  }, [disabled]);

  const recording = state === 'recording';
  const working = state === 'requesting' || state === 'transcribing';
  const label = recording ? 'Stop and transcribe voice message' : working ? 'Preparing voice input' : 'Start local push-to-talk';

  async function refreshMicrophones() {
    const request = ++deviceRequest.current;
    setDeviceStatus('Checking available microphones…');
    try {
      if (!navigator.mediaDevices?.enumerateDevices) throw new Error('unavailable');
      const result = await listLocalMicrophones(navigator.mediaDevices);
      if (!mountedRef.current || request !== deviceRequest.current) return;
      setMicrophones(result);
      const selection = reconcileMicrophoneSelection(selectedMicrophoneRef.current, result);
      if (selection.removed) {
        setMicrophoneId(''); setNeedsMicrophoneSelection(true);
        const message = 'The selected microphone was removed. Choose an input before recording.';
        if (activeRef.current && !activeRef.current.finishing) discard(activeRef.current, `${message} The recording was discarded.`);
        setDeviceStatus(message);
        return;
      }
      const availability = result.length ? `${result.length} microphone option(s) available.` : 'No microphone options are available. The system default may still work.';
      setDeviceStatus(availability);
    } catch {
      if (mountedRef.current && request === deviceRequest.current) setDeviceStatus('Microphone options are unavailable. Check browser permissions.');
    }
  }

  return <div className="push-to-talk-control">
    {recording && <span className="voice-level-meter" role="meter" aria-label="Microphone input level"
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((audioLevels.at(-1) ?? 0) * 100)}>
      <span className="voice-waveform" aria-hidden="true">{Array.from({ length: 16 }, (_, index) =>
        <i key={index} style={{ height: `${2 + Math.min(18, (audioLevels[index - (16 - audioLevels.length)] ?? 0) * 36)}px` }} />)}</span>
    </span>}
    {speechPlaying && <button className="push-to-talk-cancel" type="button" onClick={() => {
      if (localSpeechPlayback.interrupt()) setStatus('Speech playback interrupted.');
    }} aria-label="Interrupt speech playback" title="Interrupt speech playback"><Square aria-hidden="true" /></button>}
    <button className={`push-to-talk-button${recording ? ' recording' : ''}`} type="button" aria-label={label}
      aria-pressed={recording} title={recording ? 'Stop and transcribe' : 'Start local push-to-talk'} disabled={disabled || working}
      onClick={() => { if (recording) void stopAndTranscribe(); else if (state === 'idle' || state === 'ready' || state === 'error') void start(); }}>
      {working ? <LoaderCircle className="push-to-talk-icon spinning" aria-hidden="true" />
        : recording ? <Square className="push-to-talk-icon" aria-hidden="true" />
          : <Mic className="push-to-talk-icon" aria-hidden="true" />}
    </button>
    {(recording || working) && <button className="push-to-talk-cancel" type="button" onClick={cancel} aria-label="Cancel and discard voice input">
      <X aria-hidden="true" />
    </button>}
    {status && <span className={`push-to-talk-status ${state}`} role={state === 'error' ? 'alert' : 'status'} aria-live={state === 'error' ? 'assertive' : 'polite'}>{status}</span>}
    {turnTiming && <details className="voice-device-settings"><summary>Voice turn timing</summary>
      <span>Browser timings for this turn. {turnTiming.captureToSpeechMs === null ? 'Speech start was not measured.' : `Speech detected after ${turnTiming.captureToSpeechMs} ms.`}
        {' '}{turnTiming.speechToPreviewMs === null ? 'Live preview was not measured.' : `First preview after ${turnTiming.speechToPreviewMs} ms of detected speech.`}
        {' '}{turnTiming.stopToTranscriptMs === null ? 'Final transcript timing was not measured.' : `Final transcript ${turnTiming.stopToTranscriptMs} ms after Stop.`}</span>
    </details>}
    {state === 'error' && <button type="button" className="push-to-talk-cancel" onClick={() => {
      if (deviceSettingsRef.current) deviceSettingsRef.current.open = true;
      void refreshMicrophones();
      document.getElementById('voice-microphone')?.focus();
    }}>Review microphone settings</button>}
    <details className="voice-device-settings" ref={deviceSettingsRef} onToggle={event => {
      if (event.currentTarget.open && !deviceStatus) void refreshMicrophones();
    }}><summary>Microphone settings</summary>
      <label htmlFor="voice-microphone">Input device</label>
      <select id="voice-microphone" value={microphoneChoiceValue(microphoneId, needsMicrophoneSelection)} disabled={recording || working} onChange={event => {
        const selected = parseMicrophoneChoice(event.target.value, microphones);
        if (selected === null) return;
        deviceRequest.current++;
        setMicrophoneId(selected);
        setNeedsMicrophoneSelection(false); setDeviceStatus('Microphone selection updated.');
        if (state === 'error') { setState('idle'); setStatus(''); }
      }}>
        {needsMicrophoneSelection && <option value="" disabled>Choose an input</option>}
        <option value="default">System default</option>{microphones.map(device => <option key={device.id} value={`device:${device.id}`}>{device.label}</option>)}
      </select>
      <label><input type="checkbox" checked={bargeIn} disabled={recording || working}
        onChange={event => setBargeIn(event.target.checked)} /> Interrupt playback when I speak</label>
      <span>While push to talk is active, local speech detection can pause playback. If echo cancellation or detection is unavailable, playback pauses immediately.</span>
      <label><input type="checkbox" checked={endAfterSpeech} disabled={recording || working}
        onChange={event => setEndAfterSpeech(event.target.checked)} /> Stop after a spoken turn</label>
      <span>After speech and a short pause, stop the microphone and add a local transcript for review. Nothing is sent automatically. If detection is unavailable, use Stop manually.</span>
      {endAfterSpeech && <><label htmlFor="voice-turn-pause">Pause before stopping</label>
        <select id="voice-turn-pause" value={speechPauseMs} disabled={recording || working} onChange={event => {
          const value = Number(event.target.value);
          if ([1_000, 1_800, 2_500].includes(value)) setSpeechPauseMs(value);
        }}>
          <option value={1_000}>1 second</option><option value={1_800}>1.8 seconds</option><option value={2_500}>2.5 seconds</option>
        </select><span>Choose a longer pause to leave more time between phrases.</span></>}
      <button type="button" disabled={recording || working} onClick={() => void refreshMicrophones()}>Refresh microphones</button>
      {deviceStatus && <span role="status">{deviceStatus}</span>}
    </details>
  </div>;
}
