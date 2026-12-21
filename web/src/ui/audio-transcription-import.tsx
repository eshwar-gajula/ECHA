import { useEffect, useId, useRef, useState } from 'react';
import { LOCAL_SPEECH_SAMPLE_RATE } from '../voice/audio';
import { createLocalSpeechRecognizer } from '../voice/local-speech';
import { normalizeLocalWav, selectLocalWavPreview } from '../voice/local-wav';
import { Button } from './button';
import { audioImportRange, audioTranscriptExport, isLocalWavFile, MAX_IMPORTED_TRANSCRIPT, MAX_TRANSCRIPT_IMPORT_BYTES, parseAudioTranscript, reviewedAudioTranscript } from './audio-transcription-validation';
import { createLocalAudioPreview } from './local-audio-preview';
import { watchCapturePageVisibility } from './media-capture-session';
import { localSpeechPlayback } from '../voice/speech-playback';
import { speechWebVtt, type SpeechCaption } from '../voice/speech-captions';
import { SpeechCaptionEditor } from './speech-caption-editor';
import { audioSeekPosition, audioSeekTime } from '../voice/audio-seek';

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
  const intervalAudio = useRef<HTMLAudioElement>(null);
  const [previewOwner] = useState(() => createLocalAudioPreview());
  const [intervalOwner] = useState(() => createLocalAudioPreview());
  const intervalOperation = useRef<AbortController | null>(null);
  const [intervalPreview, setIntervalPreview] = useState<string | null>(null);
  const [intervalBusy, setIntervalBusy] = useState(false);
  const [intervalDuration, setIntervalDuration] = useState<number | null>(null);
  const [intervalPosition, setIntervalPosition] = useState('0');
  const editingIntervalPosition = useRef(false);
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
  const transcriptInput = useRef<HTMLInputElement>(null);
  const transcriptImport = useRef(0);
  const [transcriptImportError, setTranscriptImportError] = useState('');
  const [captionRequested, setCaptionRequested] = useState(false);
  const [captions, setCaptions] = useState<{ cues: SpeechCaption[]; duration: number } | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const exports = useRef(new Map<string, number>());
  const available = Boolean(scopeId && apiToken.length >= 32 && !disabled);

  useEffect(() => {
    function release() {
      transcriptImport.current++;
      if (audio.current) { localSpeechPlayback.stopped(audio.current); audio.current.pause(); audio.current.removeAttribute('src'); audio.current.load(); }
      if (intervalAudio.current) { localSpeechPlayback.stopped(intervalAudio.current); intervalAudio.current.pause(); intervalAudio.current.removeAttribute('src'); intervalAudio.current.load(); }
      intervalOperation.current?.abort(); intervalOperation.current = null; intervalOwner.clear();
      for (const [url, timer] of exports.current) { window.clearTimeout(timer); URL.revokeObjectURL(url); }
      exports.current.clear();
      previewOwner.clear();
      session.current?.controller.abort(); session.current?.recognizer.dispose(); session.current = null;
    }
    const unwatch = watchCapturePageVisibility(document, window, () => {
      if (!previewOwner.current() && !session.current && !intervalOperation.current && !intervalOwner.current()) return;
      release(); setPreview(null); setFile(null); setConsent(false); setTranscript(''); setBusy(false); setError('');
      setIntervalPreview(null); setIntervalBusy(false); setCaptions(null); setCaptionRequested(false);
      setIntervalDuration(null); setIntervalPosition('0'); editingIntervalPosition.current = false;
      setUseRange(false); setStart('0'); setDuration('60');
      if (input.current) input.current.value = '';
      setStatus('Audio and transcript cleared when the page was hidden.');
    });
    return () => { unwatch(); release(); };
  }, [previewOwner, intervalOwner]);

  function clearIntervalPreview() {
    intervalOperation.current?.abort(); intervalOperation.current = null;
    if (intervalAudio.current) { localSpeechPlayback.stopped(intervalAudio.current); intervalAudio.current.pause(); intervalAudio.current.removeAttribute('src'); intervalAudio.current.load(); }
    intervalOwner.clear(); setIntervalPreview(null); setIntervalBusy(false); setIntervalDuration(null); setIntervalPosition('0'); editingIntervalPosition.current = false;
  }
  function seekInterval(time: number | null) {
    const player = intervalAudio.current;
    if (!player || time === null) return;
    const target = audioSeekTime(time, player.duration);
    if (target === null) return;
    try { player.currentTime = target; setIntervalPosition((Math.round(target * 1000) / 1000).toString()); }
    catch { setError('The selected audio position could not be reached.'); }
  }
  async function previewInterval() {
    if (!available || !file || !range || intervalOperation.current) return;
    clearIntervalPreview();
    const controller = new AbortController(); intervalOperation.current = controller; setIntervalBusy(true); setError('');
    let input: Uint8Array | undefined, output: Uint8Array | undefined;
    try {
      input = new Uint8Array(await file.arrayBuffer());
      controller.signal.throwIfAborted();
      output = selectLocalWavPreview(input, range, controller.signal);
      controller.signal.throwIfAborted();
      setIntervalPreview(intervalOwner.replace(new Blob([output.buffer as ArrayBuffer], { type: 'audio/wav' })));
    } catch (problem) {
      if (!controller.signal.aborted && intervalOperation.current === controller)
        setError(problem instanceof Error && problem.message === 'AUDIO_RANGE_INVALID'
          ? 'The selected interval must fit within the WAV file. Check the start and duration.'
          : 'This WAV interval could not be previewed locally.');
    } finally {
      input?.fill(0); output?.fill(0);
      if (intervalOperation.current === controller) { intervalOperation.current = null; setIntervalBusy(false); }
    }
  }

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
    transcriptImport.current++; setTranscriptImportError('');
    setCaptions(null); setCaptionRequested(false);
    stop(); clearPreview(); clearIntervalPreview(); setFile(null); setConsent(false); setTranscript(''); setError(''); setStatus('Audio and transcript cleared.');
    setUseRange(false); setStart('0'); setDuration('60');
    if (input.current) input.current.value = '';
  }
  function select(next: File | undefined) {
    transcriptImport.current++; setTranscriptImportError('');
    setCaptions(null); setCaptionRequested(false);
    stop(); clearPreview(); clearIntervalPreview(); setFile(null); setConsent(false); setTranscript(''); setStatus(''); setError('');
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
    transcriptImport.current++; setTranscriptImportError('');
    if (!available || !file || !consent || (useRange && !range) || session.current) return;
    audio.current?.pause(); clearIntervalPreview();
    const controller = new AbortController();
    const recognizer = createLocalSpeechRecognizer({ apiToken, timestamps: captionRequested, onProgress: progress => {
      if (session.current?.controller === controller && !controller.signal.aborted)
        setStatus(progress.stage === 'transcribing' ? 'Transcribing on this device…' : 'Preparing the local speech model…');
    } });
    const active = { controller, recognizer };
    session.current = active; setBusy(true); setConsent(false); setError(''); setTranscript(''); setCaptions(null);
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
      if (result.captions) setCaptions({ cues: result.captions, duration: samples.length / LOCAL_SPEECH_SAMPLE_RATE });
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
  async function importTranscript(file: File | undefined) {
    const current = ++transcriptImport.current;
    setTranscriptImportError('');
    if (!available || !file) return;
    let bytes: Uint8Array | undefined;
    try {
      if (!/\.txt$/iu.test(file.name) || !file.size || file.size > MAX_TRANSCRIPT_IMPORT_BYTES ||
          !['', 'text/plain', 'application/octet-stream'].includes(file.type.toLowerCase().split(';')[0]!)) throw new Error('INVALID');
      bytes = new Uint8Array(await file.arrayBuffer());
      if (current !== transcriptImport.current) return;
      const text = parseAudioTranscript(bytes);
      if (!text) throw new Error('INVALID');
      setTranscript(text); setStatus('Transcript imported locally. Review it before exporting or adding it to the draft.');
    } catch {
      if (current === transcriptImport.current) setTranscriptImportError('Choose a valid UTF-8 TXT file within the transcript size limit. Existing text was preserved.');
    } finally {
      bytes?.fill(0);
      if (current === transcriptImport.current && transcriptInput.current) transcriptInput.current.value = '';
    }
  }
  function downloadTranscript() {
    if (!available) return;
    const blob = audioTranscriptExport(transcript);
    if (!blob) { setError('This transcript contains invalid text and cannot be exported.'); return; }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = 'echa-reviewed-transcript.txt'; link.hidden = true;
    document.body.appendChild(link);
    try { link.click(); } finally {
      link.remove();
      const timer = window.setTimeout(() => { URL.revokeObjectURL(url); exports.current.delete(url); }, 30_000);
      exports.current.set(url, timer);
    }
    setStatus('Reviewed transcript download prepared locally.');
  }
  function downloadCaptions(edited?: SpeechCaption[]) {
    if (!available || !captions) return;
    const vtt = speechWebVtt(edited ?? captions.cues, captions.duration);
    if (!vtt) { setError('The model did not provide valid caption timestamps.'); return; }
    const url = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = edited ? 'echa-edited-captions.vtt' : 'echa-audio-captions.vtt'; link.hidden = true;
    document.body.appendChild(link);
    try { link.click(); } finally {
      link.remove(); const timer = window.setTimeout(() => { URL.revokeObjectURL(url); exports.current.delete(url); }, 30_000);
      exports.current.set(url, timer);
    }
    setStatus('Caption download prepared locally.');
  }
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
        onChange={event => { clearIntervalPreview(); setUseRange(event.target.checked); setConsent(false); setTranscript(''); setCaptions(null); }} /> Select an interval from this WAV</label>
      {useRange && <div className="audio-import-range">
        <label>Start in seconds <input type="number" min="0" max="86400" step="0.001" value={start}
          onChange={event => { clearIntervalPreview(); setStart(event.target.value); setConsent(false); setTranscript(''); setCaptions(null); }} /></label>
        <label>Duration in seconds <input type="number" min="0.25" max="60" step="0.001" value={duration}
          onChange={event => { clearIntervalPreview(); setDuration(event.target.value); setConsent(false); setTranscript(''); setCaptions(null); }} /></label>
        {!range && <p role="alert">Enter a valid start and a duration from 0.25 to 60 seconds.</p>}
        <Button variant="outline" disabled={!file || !range || intervalBusy} onClick={() => void previewInterval()}>Preview selected interval</Button>
        {intervalPreview && <><audio ref={intervalAudio} src={intervalPreview} controls preload="metadata" aria-label="Selected WAV interval preview"
          onLoadedMetadata={event => {
            const duration = event.currentTarget.duration;
            if (Number.isFinite(duration) && duration > 0) setIntervalDuration(duration);
          }} onTimeUpdate={event => {
            if (!editingIntervalPosition.current) setIntervalPosition((Math.round(event.currentTarget.currentTime * 1000) / 1000).toString());
          }}
          onPlay={event => localSpeechPlayback.start(event.currentTarget)} onPause={event => localSpeechPlayback.stopped(event.currentTarget)}
          onEnded={event => localSpeechPlayback.stopped(event.currentTarget)} onError={() => {
            if (intervalOwner.current() !== intervalPreview) return;
            clearIntervalPreview(); setError('This audio interval could not be played.');
          }} />
          {intervalDuration !== null && <div className="audio-interval-seek" aria-label="Selected interval navigation">
            <label>Position in interval (seconds) <input type="number" min="0" max={intervalDuration} step="0.001" value={intervalPosition}
              onFocus={() => { editingIntervalPosition.current = true; }} onBlur={() => { editingIntervalPosition.current = false; }}
              onChange={event => setIntervalPosition(event.target.value)} /></label>
            <Button variant="outline" size="sm" disabled={audioSeekPosition(intervalPosition, intervalDuration) === null}
              onClick={() => seekInterval(audioSeekPosition(intervalPosition, intervalDuration))}>Go to position</Button>
            <Button variant="outline" size="sm" onClick={() => seekInterval((intervalAudio.current?.currentTime ?? 0) - 5)}>Back 5 seconds</Button>
            <Button variant="outline" size="sm" onClick={() => seekInterval((intervalAudio.current?.currentTime ?? 0) + 5)}>Forward 5 seconds</Button>
          </div>}
          <a className="audio-interval-download" href={intervalPreview} download="echa-audio-interval.wav">Download selected interval (WAV)</a>
        </>}
      </div>}
      <label className="audio-import-consent"><input type="checkbox" data-audio-consent checked={consent}
        disabled={!file || (useRange && !range)}
        onChange={event => setConsent(event.target.checked)} /> I consent to transcribe this file on this device.</label>
      <label className="audio-import-consent"><input type="checkbox" data-audio-captions checked={captionRequested} disabled={!file}
        onChange={event => { setCaptionRequested(event.target.checked); setConsent(false); setCaptions(null); setTranscript(''); setStatus(''); }} /> Request timestamped captions for WebVTT export</label>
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
        aria-invalid={!reviewed} onChange={event => { transcriptImport.current++; setTranscript(event.target.value); setTranscriptImportError(''); }} />
      <label htmlFor={id + '-transcript-import'}>Import reviewed text (UTF-8 TXT)</label>
      <input ref={transcriptInput} id={id + '-transcript-import'} type="file" accept=".txt,text/plain" disabled={!available || busy}
        onChange={event => void importTranscript(event.target.files?.[0])} />
      {transcriptImportError && <p role="alert">{transcriptImportError}</p>}
      <Button variant="outline" disabled={!available || !reviewed} onClick={downloadTranscript}>Download reviewed transcript (TXT)</Button>
      {captions && <><p>Captions use the original recognition and are timed from the start of the selected audio. Editing the transcript does not change caption text.</p>
        <details><summary>Review original caption text and timing</summary><pre>{speechWebVtt(captions.cues, captions.duration)}</pre></details>
        <Button variant="outline" disabled={!available} onClick={() => downloadCaptions()}>Download original captions (VTT)</Button>
        {preview && <SpeechCaptionEditor key={JSON.stringify(captions.cues)} cues={captions.cues} duration={captions.duration}
          sourceUrl={preview} sourceOffset={useRange ? (range?.startSeconds ?? 0) : 0}
          onDownload={downloadCaptions} />}</>}
      {captionRequested && !captions && <p role="status">The model did not return valid caption timestamps.</p>}
      <Button disabled={!available || !reviewed} onClick={() => {
        if (!available || !reviewed) return;
        onTranscript(reviewed); clear(); setStatus('Transcript added to your draft.');
      }}>Add transcript to draft</Button>
    </div>}
  </section>;
}
