import { useEffect, useId, useRef, useState } from 'react';
import { LOCAL_SPEECH_SAMPLE_RATE } from '../voice/audio';
import { createLocalSpeechRecognizer } from '../voice/local-speech';
import { normalizeLocalWav } from '../voice/local-wav';
import { Button } from './button';
import { audioImportRange, isLocalWavFile, MAX_IMPORTED_TRANSCRIPT, reviewedAudioTranscript } from './audio-transcription-validation';
import { createLocalAudioPreview } from './local-audio-preview';
import { watchCapturePageVisibility } from './media-capture-session';
import { localSpeechPlayback } from '../voice/speech-playback';

export type AudioTranscriptionImportProps = {
  scopeId: string | null;
  apiToken: string;
  onTranscript: (text: string) => void;
  disabled?: boolean;
};

/** Import and review a local WAV without uploading its audio. */
export function AudioTranscriptionImport(props: AudioTranscriptionImportProps) {
  return <AudioImportForm key={JSON.stringify([props.scopeId, Boolean(props.disabled)])} {...props} />;
}

function AudioImportForm({ scopeId, apiToken, onTranscript, disabled = false }: AudioTranscriptionImportProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const [previewOwner] = useState(() => createLocalAudioPreview());
  const [preview, setPreview] = useState<string | null>(null);
  const session = useRef<{ controller: AbortController; recognizer: ReturnType<typeof createLocalSpeechRecognizer> } | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [useRange, setUseRange] = useState(false);
  const [start, setStart] = useState('0');
  const [duration, setDuration] = useState('60');
  const range = audioImportRange(start, duration);
  const [busy, setBusy] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const available = Boolean(scopeId && apiToken.length >= 32 && !disabled);

  useEffect(() => {
    function release() {
      if (audio.current) { localSpeechPlayback.stopped(audio.current); audio.current.pause(); audio.current.removeAttribute('src'); audio.current.load(); }
      previewOwner.clear();
      session.current?.controller.abort(); session.current?.recognizer.dispose(); session.current = null;
    }
    const unwatch = watchCapturePageVisibility(document, window, () => {
      if (!previewOwner.current() && !session.current) return;
      release(); setPreview(null); setFile(null); setConsent(false); setTranscript(''); setBusy(false); setError('');
      setUseRange(false); setStart('0'); setDuration('60');
      if (input.current) input.current.value = '';
      setStatus('Audio and transcript cleared when the page was hidden.');
    });
    return () => { unwatch(); release(); };
  }, [previewOwner]);

  function clearPreview() {
    if (audio.current) { localSpeechPlayback.stopped(audio.current); audio.current.pause(); audio.current.removeAttribute('src'); audio.current.load(); }
    previewOwner.clear(); setPreview(null);
  }

  function stop() {
    const active = session.current;
    session.current = null;
    active?.controller.abort(); active?.recognizer.dispose();
    setBusy(false);
  }
  function clear() {
    stop(); clearPreview(); setFile(null); setConsent(false); setTranscript(''); setError(''); setStatus('Audio and transcript cleared.');
    setUseRange(false); setStart('0'); setDuration('60');
    if (input.current) input.current.value = '';
  }
  function select(next: File | undefined) {
    stop(); clearPreview(); setFile(null); setConsent(false); setTranscript(''); setStatus(''); setError('');
    setUseRange(false); setStart('0'); setDuration('60');
    if (next && !isLocalWavFile(next)) {
      setError('Choose a WAV file up to 24 MiB.');
      if (input.current) input.current.value = '';
      return;
    }
    if (!next) return;
    try { setPreview(previewOwner.replace(next)); setFile(next); }
    catch { setError('Could not preview this audio file. Choose another file.'); }
  }
  async function transcribe() {
    if (!available || !file || !consent || (useRange && !range) || session.current) return;
    audio.current?.pause();
    const controller = new AbortController();
    const recognizer = createLocalSpeechRecognizer({ apiToken, onProgress: progress => {
      if (session.current?.controller === controller && !controller.signal.aborted)
        setStatus(progress.stage === 'transcribing' ? 'Transcribing on this device…' : 'Preparing the local speech model…');
    } });
    const active = { controller, recognizer };
    session.current = active; setBusy(true); setConsent(false); setError(''); setTranscript('');
    setStatus('Checking the WAV file locally…');
    let bytes: Uint8Array | undefined, samples: Float32Array | undefined;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
      controller.signal.throwIfAborted();
      samples = await normalizeLocalWav(bytes, controller.signal, useRange ? range! : undefined);
      bytes.fill(0); bytes = undefined;
      controller.signal.throwIfAborted();
      const result = await recognizer.transcribeAudio(samples, LOCAL_SPEECH_SAMPLE_RATE, controller.signal);
      if (session.current !== active || controller.signal.aborted) return;
      const text = reviewedAudioTranscript(result.text);
      if (!text) { setStatus('No usable speech was detected.'); return; }
      setTranscript(text); setStatus('Transcript ready. Review and edit it before adding it to the draft.');
    } catch (problem) {
      if (session.current !== active || controller.signal.aborted) return;
      const code = problem instanceof Error ? problem.message : '';
      setStatus('');
      setError(code === 'AUDIO_RANGE_INVALID' ? 'The selected interval must fit within the WAV file. Check the start and duration.'
        : code === 'AUDIO_DURATION_INVALID' ? 'Choose a recording between 0.25 and 60 seconds, or select an interval.'
        : code === 'AUDIO_INPUT_INVALID' ? 'Choose an uncompressed 16-bit PCM WAV with one or two channels at 8–96 kHz.'
          : 'Local transcription failed. Check that the speech model is installed and try again.');
    } finally {
      bytes?.fill(0); samples?.fill(0); recognizer.dispose();
      if (session.current === active) { session.current = null; setBusy(false); }
    }
  }
  const reviewed = reviewedAudioTranscript(transcript);
  return <section className="audio-transcription-import" aria-labelledby={id + '-title'}>
    <h3 id={id + '-title'}>Transcribe a WAV file</h3>
    <p>Import a 16-bit PCM WAV and transcribe up to 60 seconds at a time. Audio stays in this browser. The local service may supply the pinned speech model.</p>
    {!available && <p role="status">Select an available project to import audio.</p>}
    <fieldset disabled={!available || busy}>
      <legend>Audio import</legend>
      <label htmlFor={id + '-file'}>WAV file, up to 24 MiB</label>
      <input ref={input} id={id + '-file'} type="file" accept=".wav,audio/wav,audio/x-wav"
        onChange={event => select(event.target.files?.[0])} />
      {file && <p>Selected: {file.name}</p>}
      {preview && <audio ref={audio} src={preview} controls preload="metadata" aria-label="Local audio preview"
        onPlay={event => localSpeechPlayback.start(event.currentTarget)}
        onPause={event => localSpeechPlayback.stopped(event.currentTarget)}
        onEnded={event => localSpeechPlayback.stopped(event.currentTarget)} onError={() => {
        if (previewOwner.current() !== preview) return;
        stop(); clearPreview(); setFile(null); setConsent(false); setTranscript(''); setStatus('');
        if (input.current) input.current.value = '';
        setError('This audio could not be previewed. Choose another WAV file.');
      }} />}
      <label className="audio-import-consent"><input type="checkbox" data-audio-range checked={useRange} disabled={!file}
        onChange={event => { setUseRange(event.target.checked); setConsent(false); setTranscript(''); }} /> Select an interval from this WAV</label>
      {useRange && <div className="audio-import-range">
        <label>Start in seconds <input type="number" min="0" max="86400" step="0.001" value={start}
          onChange={event => { setStart(event.target.value); setConsent(false); setTranscript(''); }} /></label>
        <label>Duration in seconds <input type="number" min="0.25" max="60" step="0.001" value={duration}
          onChange={event => { setDuration(event.target.value); setConsent(false); setTranscript(''); }} /></label>
        {!range && <p role="alert">Enter a valid start and a duration from 0.25 to 60 seconds.</p>}
      </div>}
      <label className="audio-import-consent"><input type="checkbox" data-audio-consent checked={consent}
        disabled={!file || (useRange && !range)}
        onChange={event => setConsent(event.target.checked)} /> I consent to transcribe this file on this device.</label>
    </fieldset>
    <div className="audio-import-actions">
      <Button disabled={!available || !file || !consent || (useRange && !range) || busy} onClick={() => void transcribe()}>Transcribe locally</Button>
      {busy && <Button variant="outline" onClick={() => { stop(); setStatus('Transcription cancelled.'); }}>Cancel transcription</Button>}
      {file && !busy && <Button variant="outline" onClick={clear}>Clear audio and transcript</Button>}
    </div>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    {transcript && <div className="audio-import-review">
      <label htmlFor={id + '-transcript'}>Review transcript</label>
      <textarea id={id + '-transcript'} value={transcript} maxLength={MAX_IMPORTED_TRANSCRIPT}
        aria-invalid={!reviewed} onChange={event => setTranscript(event.target.value)} />
      <Button disabled={!available || !reviewed} onClick={() => {
        if (!available || !reviewed) return;
        onTranscript(reviewed); clear(); setStatus('Transcript added to your draft.');
      }}>Add transcript to draft</Button>
    </div>}
  </section>;
}
