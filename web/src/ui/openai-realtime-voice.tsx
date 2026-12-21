import { useEffect, useRef, useState } from 'react';
import { AudioLines, Mic, ShieldCheck } from 'lucide-react';
import type { createApi, RealtimeVoiceStatus } from '../api';
import { OpenAIRealtimeSession, type RealtimePhase } from '../voice/openai-realtime-session';
import { RealtimeTranscript, type RealtimeTranscriptEntry } from '../voice/realtime-transcript';
import { useCloudMicrophoneSelection } from '../voice/use-cloud-microphone-selection';
import { createRealtimeVoiceTiming } from '../voice/realtime-voice-timing';
import { realtimeVoiceFailureMessage } from '../voice/realtime-voice-failure';
import { Button } from './button';
import './openai-realtime-voice.css';

type Props = { client: ReturnType<typeof createApi>; projectId: string; onUseTranscript?: (text: string) => void;
  onReviewTask?: (text: string) => void };

export function OpenAIRealtimeVoicePanel(props: Props) {
  const [open, setOpen] = useState(false);
  return <details className="realtime-voice-panel" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><AudioLines aria-hidden="true" /><span>OpenAI live cloud voice</span></summary>
    {open && <OpenAIRealtimeVoice {...props} />}
  </details>;
}

/** Cloud audio is a separate, explicitly consented session with no task or tool access. */
export function OpenAIRealtimeVoice({ client, projectId, onUseTranscript, onReviewTask }: Props) {
  const [availability, setAvailability] = useState<RealtimeVoiceStatus | null>(null);
  const [checkError, setCheckError] = useState(false);
  const [consent, setConsent] = useState(false);
  const [transcriptionConsent, setTranscriptionConsent] = useState(false);
  const [phase, setPhase] = useState<RealtimePhase | 'idle' | 'error'>('idle');
  const [muted, setMuted] = useState(false);
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const session = useRef<OpenAIRealtimeSession | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const transcript = useRef(new RealtimeTranscript());
  const [entries, setEntries] = useState<RealtimeTranscriptEntry[]>([]);
  const [microphoneNotice, setMicrophoneNotice] = useState('');
  const [failureMessage, setFailureMessage] = useState('');
  const timing = useRef<ReturnType<typeof createRealtimeVoiceTiming> | null>(null);
  const [timingResult, setTimingResult] = useState<ReturnType<ReturnType<typeof createRealtimeVoiceTiming>['snapshot']> | null>(null);
  const active = phase === 'connecting' || phase === 'listening' || phase === 'speaking';
  const microphone = useCloudMicrophoneSelection({ active, onRevoked: () => {
    stop(); setMicrophoneNotice('Cloud voice stopped because the microphone selection changed. Review the input and consent before restarting.');
  } });

  useEffect(() => {
    const controller = new AbortController();
    setAvailability(null); setCheckError(false); setConsent(false); setTranscriptionConsent(false); setPhase('idle'); setMuted(false); setMicrophoneNotice(''); setFailureMessage('');
    void client.realtimeVoiceStatus(projectId, controller.signal).then(result => {
      if (!controller.signal.aborted) setAvailability(result);
    }).catch(() => { if (!controller.signal.aborted) setCheckError(true); });
    const stopOnHide = () => {
      if (document.visibilityState !== 'hidden') return;
      const current = session.current; session.current = null; current?.stop();
      transcript.current.clear(); setEntries([]);
      timing.current = null; setTimingResult(null);
      if (audio.current) { audio.current.pause(); audio.current.srcObject = null; }
      setPhase('disconnected'); setConsent(false); setTranscriptionConsent(false); setMuted(false); setPlaybackBlocked(false);
    };
    document.addEventListener('visibilitychange', stopOnHide);
    return () => {
      controller.abort(); document.removeEventListener('visibilitychange', stopOnHide);
      const current = session.current; session.current = null; current?.stop();
      transcript.current.clear();
      if (audio.current) { audio.current.pause(); audio.current.srcObject = null; }
    };
  }, [client, projectId]);

  function stop() {
    const current = session.current; session.current = null; current?.stop();
    transcript.current.clear(); setEntries([]);
    if (audio.current) { audio.current.pause(); audio.current.srcObject = null; }
    setPhase('disconnected'); setConsent(false); setTranscriptionConsent(false); setMuted(false); setPlaybackBlocked(false);
    timing.current = null; setTimingResult(null);
  }

  async function start() {
    if (!consent || !availability?.available || (availability.transcription && !transcriptionConsent) || session.current) return;
    const constraints = microphone.audioConstraints();
    if (!constraints) return;
    setMicrophoneNotice('');
    setFailureMessage('');
    timing.current = createRealtimeVoiceTiming(); setTimingResult(timing.current.snapshot());
    transcript.current.clear(); setEntries([]);
    const current = new OpenAIRealtimeSession({
      microphone: () => {
        if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined')
          return Promise.reject(new Error('VOICE_UNAVAILABLE'));
        return navigator.mediaDevices.getUserMedia(constraints);
      },
      peer: () => new RTCPeerConnection(),
      credential: signal => client.createRealtimeVoiceSession(projectId, signal, transcriptionConsent),
      policy: signal => client.realtimeVoiceStatus(projectId, signal),
      onEvent: event => {
        if (session.current === current && event && typeof event === 'object' && 'type' in event &&
            ['input_audio_buffer.speech_started', 'input_audio_buffer.speech_stopped', 'response.created', 'response.done',
              'output_audio_buffer.started', 'output_audio_buffer.stopped', 'output_audio_buffer.cleared'].includes(String(event.type))) {
          timing.current?.ingest(event);
          setTimingResult(timing.current?.snapshot() ?? null);
        }
        if (session.current === current && availability.transcription && transcript.current.ingest(event)) {
          setEntries(transcript.current.snapshot());
        }
      },
      fetcher: fetch
    }, next => { if (session.current === current) {
      if (next === 'listening') timing.current?.listening();
      setTimingResult(timing.current?.snapshot() ?? null); setPhase(next);
    } }, stream => {
      if (session.current !== current || !audio.current) return;
      audio.current.srcObject = stream;
      void audio.current.play().catch(() => { if (session.current === current) setPlaybackBlocked(true); });
    }, () => {
      if (session.current !== current) return;
      stop(); setFailureMessage(realtimeVoiceFailureMessage(null)); setPhase('error');
    });
    session.current = current;
    try { await current.start(); }
    catch (error) { if (session.current === current) { stop(); setFailureMessage(realtimeVoiceFailureMessage(error)); setPhase('error'); } }
  }

  return <section className="realtime-voice-controls" aria-label="OpenAI cloud voice" data-phase={phase}>
    <div className="realtime-voice-disclosure"><ShieldCheck aria-hidden="true" /><p>Live voice sends microphone audio directly to OpenAI. This session has no access to project files, chat history, tasks or tools. Audio is not saved by ECHA.{availability?.transcription && ' Cloud transcription is enabled and billed separately. Transcripts are shown temporarily in this panel.'}</p></div>
    {!availability && !checkError && <p role="status">Checking cloud voice availability…</p>}
    {checkError && <p role="alert">Cloud voice availability could not be checked. Reopen this panel to retry.</p>}
    {availability && !availability.available && <p role="status">{availability.reason === 'not-configured'
      ? 'Cloud voice is not configured on this ECHA device.' : 'Cloud-assisted project privacy is required.'}</p>}
    {availability?.available && <>
      <p className="realtime-voice-model">Model · {availability.model ?? 'OpenAI Realtime'}</p>
      {!active && <details className="realtime-microphone-settings" onToggle={event => { if (event.currentTarget.open) void microphone.refresh(); }}>
        <summary>Microphone settings</summary>
        <label>Audio input<select value={microphone.choice} onChange={event => { microphone.choose(event.target.value); setMicrophoneNotice(''); }}>
          {microphone.needsSelection && <option value="" disabled>Choose an input</option>}
          <option value="default">System default</option>
          {microphone.devices.map(device => <option key={device.id} value={`device:${device.id}`}>{device.label}</option>)}
        </select></label>
        <Button type="button" variant="outline" onClick={() => void microphone.refresh()}>Refresh microphones</Button>
        {microphone.status && <p role="status">{microphone.status}</p>}
        <p>Device names may be limited by browser permissions. Selecting an input does not start capture.</p>
      </details>}
      {microphoneNotice && <p role="alert">{microphoneNotice}</p>}
      {phase === 'error' && failureMessage && <p role="alert">{failureMessage}</p>}
      {!active && <label className="realtime-voice-consent"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} /> <span>I agree to send live microphone audio to OpenAI for this session.</span></label>}
      {!active && availability.transcription && <label className="realtime-voice-consent"><input type="checkbox" checked={transcriptionConsent} onChange={event => setTranscriptionConsent(event.target.checked)} /> <span>I also agree to separately billed cloud transcription for this session.</span></label>}
      {!active && <Button type="button" disabled={!consent || microphone.needsSelection || Boolean(availability.transcription && !transcriptionConsent)} onClick={() => void start()}>Start cloud voice</Button>}
      {active && <div className="realtime-voice-actions">
        <Button type="button" variant="outline" aria-pressed={muted} onClick={() => { session.current?.mute(!muted); setMuted(!muted); }}>
          {muted ? 'Unmute microphone' : 'Mute microphone'}</Button>
        <Button type="button" variant="outline" disabled={phase !== 'speaking'} onClick={() => {
          timing.current?.interruptRequested(); setTimingResult(timing.current?.snapshot() ?? null); session.current?.interrupt();
        }}>Interrupt response</Button>
        <Button type="button" variant="outline" onClick={stop}>Stop cloud voice</Button>
      </div>}
    </>}
    <audio ref={audio} autoPlay aria-label="Cloud voice response" />
    {active && timingResult && <details className="realtime-microphone-settings"><summary>Voice timing</summary>
      <p>Request to listening · {timingResult.requestToListeningMs === null ? 'Not measured' : `${timingResult.requestToListeningMs} ms`}</p>
      <p>Request to first playback event · {timingResult.requestToPlaybackMs === null ? 'Not measured' : `${timingResult.requestToPlaybackMs} ms`}</p>
      <p>Last measured speech stop to playback · {timingResult.speechStopToPlaybackMs === null ? 'Not measured' : `${timingResult.speechStopToPlaybackMs} ms`}</p>
      <p>Interrupt to playback acknowledgment · {timingResult.interruptAcknowledgmentMs === null ? 'Not measured' : `${timingResult.interruptAcknowledgmentMs} ms`}</p>
      <p>Browser event timing includes connection and service delays. It does not measure physical speaker output.</p>
    </details>}
    {active && entries.length > 0 && <section className="realtime-voice-transcript" aria-label="Live voice transcript">
      <h3>Live transcript</h3><p>Transcripts may differ from the audio. Review any text before sending it.</p>
      <ol>{entries.map(entry => <li key={entry.id}><strong>{entry.role === 'user' ? 'You' : 'OpenAI'}</strong>
        <p>{entry.text}</p>{entry.role === 'user' && onUseTranscript && <Button type="button" variant="outline"
          onClick={() => onUseTranscript(entry.text)}>Add to message draft</Button>}
        {entry.role === 'user' && onReviewTask && <Button type="button" variant="outline"
          onClick={() => onReviewTask(entry.text)}>Review as a task</Button>}</li>)}</ol>
    </section>}
    {playbackBlocked && <Button type="button" onClick={() => { void audio.current?.play().then(() => setPlaybackBlocked(false)).catch(() => {}); }}>Enable response playback</Button>}
    <p className="realtime-voice-status" role="status" aria-live="polite"><Mic aria-hidden="true" /> <span>{({ idle: 'Cloud voice is off.', connecting: 'Connecting cloud voice…', listening: muted ? 'Microphone muted.' : 'Listening to the microphone.',
      speaking: 'OpenAI is responding.', disconnected: 'Cloud voice stopped.', error: 'Cloud voice could not continue. Check microphone permission and the connection, then try again.' })[phase]}</span></p>
  </section>;
}
