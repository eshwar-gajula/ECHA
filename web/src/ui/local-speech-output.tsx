import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Download, LoaderCircle, Square, Trash2, Volume2 } from 'lucide-react';
import { Button } from './button';
import { localSpeechPlayback } from '../voice/speech-playback';
import { listLocalSpeakers, routeLocalSpeaker, type LocalSpeaker } from '../voice/speaker-devices';
import { createSpeechOutputTiming } from '../voice/speech-output-timing';
import { releaseSpeechOutput } from '../voice/speech-output-lifetime';
import { LOCAL_SPEECH_REVIEW_SECTION_CHARACTERS, speechSections } from '../voice/speech-sections';
import { canResumeSpeechSequence, nextSpeechSection } from '../voice/speech-sequence';
import { repeatSeekTarget, speechRepeatRange, type SpeechRepeatRange } from '../voice/speech-repeat';
import { applySpeechPlaybackSpeed, SPEECH_PLAYBACK_SPEEDS, speechPlaybackSpeed, type SpeechPlaybackSpeed } from '../voice/speech-playback-speed';
import './local-speech-output.css';
import { createLocalSpeechOutput, encodePcm16Wav, toSpeechText, MAX_LOCAL_SPEECH_OUTPUT_CHARACTERS,
  type LocalSpeechOutput, type LocalSpeechOutputProgress } from '../voice/local-speech-output';

type SpeechSession = { controller: AbortController; output: LocalSpeechOutput };

function progressLabel(progress: LocalSpeechOutputProgress): string {
  switch (progress.stage) {
    case 'model-loading': return 'Preparing the local voice model…';
    case 'model-downloading': return 'Loading the pinned voice model from this ECHA device…';
    case 'model-progress': {
      if (progress.loaded !== undefined && progress.total && progress.total > 0) {
        return `Loading local voice model · ${Math.max(0, Math.min(100, Math.round(progress.loaded / progress.total * 100)))}%`;
      }
      return 'Loading the local voice model…';
    }
    case 'model-ready': return 'Local voice model ready…';
    case 'synthesizing': return 'Generating speech on this device…';
  }
}

export function LocalSpeechOutput({ text, apiToken }: { text: string; apiToken: string }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [speakerId, setSpeakerId] = useState('');
  const [needsSpeakerSelection, setNeedsSpeakerSelection] = useState(false);
  const [speakers, setSpeakers] = useState<LocalSpeaker[]>([]);
  const [speakerStatus, setSpeakerStatus] = useState('');
  const [routedUrl, setRoutedUrl] = useState<string | null>(null);
  const [audioDuration, setAudioDuration] = useState<number | null>(null);
  const [repeatStart, setRepeatStart] = useState('0');
  const [repeatEnd, setRepeatEnd] = useState('');
  const [repeatRange, setRepeatRange] = useState<SpeechRepeatRange | null>(null);
  const repeatRef = useRef<SpeechRepeatRange | null>(null);
  const [playbackSpeed, setPlaybackSpeed] = useState<SpeechPlaybackSpeed>(1);
  const speakerRef = useRef('');
  const speakerRequest = useRef(0);
  const timing = useRef<ReturnType<typeof createSpeechOutputTiming> | null>(null);
  const [timingResult, setTimingResult] = useState<ReturnType<ReturnType<typeof createSpeechOutputTiming>['snapshot']> | null>(null);
  const sessionRef = useRef<SpeechSession | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const sequenceRef = useRef<number | null>(null);
  const playWhenReady = useRef(false);
  const [sequenceActive, setSequenceActive] = useState(false);
  const [sequencePaused, setSequencePaused] = useState(false);
  const [sectionIndex, setSectionIndex] = useState(0);
  const [sectionNumber, setSectionNumber] = useState('1');
  const spokenText = toSpeechText(text);
  const tooLong = spokenText.length > MAX_LOCAL_SPEECH_OUTPUT_CHARACTERS;
  const sections = useMemo(() => {
    if (!tooLong || spokenText.length > 256_000) return [];
    return speechSections(spokenText, LOCAL_SPEECH_REVIEW_SECTION_CHARACTERS);
  }, [spokenText, tooLong]);
  const selectedSection = sections[sectionIndex] ?? sections[0];
  const speechInput = tooLong ? selectedSection : spokenText;
  const validRepeat = audioDuration === null ? null : speechRepeatRange(repeatStart, repeatEnd, audioDuration);

  useLayoutEffect(() => {
    if (audioUrl && audioRef.current) applySpeechPlaybackSpeed(audioRef.current, playbackSpeed);
  }, [audioUrl, playbackSpeed]);

  function resetRepeat() {
    repeatRef.current = null; setRepeatRange(null); setAudioDuration(null); setRepeatStart('0'); setRepeatEnd('');
  }

  useEffect(() => {
    if (!repeatRange || !audioUrl) return;
    const player = audioRef.current;
    if (!player) return;
    let frame = 0;
    const tick = () => {
      const range = repeatRef.current;
      if (!range || player.paused) return;
      const target = repeatSeekTarget(player.currentTime, range);
      if (target !== null) player.currentTime = target;
      frame = requestAnimationFrame(tick);
    };
    const start = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(tick); };
    const pause = () => cancelAnimationFrame(frame);
    player.addEventListener('play', start); player.addEventListener('pause', pause);
    if (!player.paused) start();
    return () => { pause(); player.removeEventListener('play', start); player.removeEventListener('pause', pause); };
  }, [repeatRange, audioUrl]);

  async function refreshSpeakers() {
    const request = ++speakerRequest.current;
    try {
      if (!navigator.mediaDevices?.enumerateDevices) throw new Error();
      const available = await listLocalSpeakers(navigator.mediaDevices);
      if (request !== speakerRequest.current) return;
      setSpeakers(available);
      if (speakerRef.current && !available.some(item => item.id === speakerRef.current)) {
        speakerRef.current = ''; setSpeakerId(''); setNeedsSpeakerSelection(true); stopSequence(); stopGeneration(false); clearAudio();
        setSpeakerStatus('Selected speaker was removed. Playback was discarded. Choose an output before reading again.');
      } else setSpeakerStatus(available.length ? 'Speaker options updated.' : 'No speaker options reported. System default remains available.');
    } catch {
      if (request === speakerRequest.current) setSpeakerStatus('Speaker options are unavailable in this browser.');
    }
  }

  useEffect(() => {
    const devices = navigator.mediaDevices;
    const changed = () => { if (speakerRef.current) void refreshSpeakers(); };
    devices?.addEventListener?.('devicechange', changed);
    return () => { speakerRequest.current++; devices?.removeEventListener?.('devicechange', changed); };
  }, []);

  useLayoutEffect(() => {
    if (!audioUrl || !audioRef.current) { setRoutedUrl(null); return; }
    let current = true;
    setRoutedUrl(null);
    void routeLocalSpeaker(audioRef.current, speakerId).then(() => {
      if (current) setRoutedUrl(audioUrl);
    }, () => {
      if (current) { stopSequence(); setError('The selected speaker could not be used. Choose an available output and try again.'); setStatus(''); }
    });
    return () => { current = false; };
  }, [audioUrl, speakerId]);

  useLayoutEffect(() => {
    if (!audioUrl || routedUrl !== audioUrl || !playWhenReady.current || !audioRef.current) return;
    playWhenReady.current = false;
    const player = audioRef.current;
    void player.play().catch(() => {
      if (audioRef.current !== player) return;
      if (sequenceRef.current !== null) { setSequencePaused(true); setStatus('Playback was blocked. Resume the section sequence when ready.'); }
      else setStatus('Playback was blocked. Press play to hear this section.');
    });
  }, [audioUrl, routedUrl]);

  function stopSequence() {
    sequenceRef.current = null; playWhenReady.current = false; setSequenceActive(false); setSequencePaused(false);
  }

  async function resumeSequence() {
    const player = audioRef.current;
    if (!player || !canResumeSpeechSequence(sequenceRef.current, sectionIndex, !!audioUrl, player.paused)) return;
    try {
      await player.play();
      if (audioRef.current !== player || sequenceRef.current !== sectionIndex) return;
      if (player.paused) { setSequencePaused(true); setStatus('Playback is paused. Stop other voice input before resuming.'); return; }
      setSequencePaused(false); setStatus('Section sequence resumed.');
    } catch {
      if (audioRef.current === player) { setSequencePaused(true); setStatus('Playback could not resume. Check the output and try again.'); }
    }
  }

  function selectSection(next: number) {
    if (!Number.isSafeInteger(next) || next < 0 || next >= sections.length) return;
    stopSequence();
    stopGeneration(false); clearAudio(); setSectionIndex(next); setSectionNumber(String(next + 1)); setError('');
    setStatus(`Section ${next + 1} of ${sections.length} selected. Press Read aloud when ready.`);
  }

  function clearAudio() {
    resetRepeat();
    timing.current = null; setTimingResult(null);
    releaseSpeechOutput({ session: null, player: audioRef.current, url: audioUrlRef.current,
      stopped: localSpeechPlayback.stopped, revoke: url => URL.revokeObjectURL(url) });
    audioRef.current = null;
    audioUrlRef.current = null;
    setAudioUrl(null);
  }

  function stopGeneration(announce = true) {
    const session = sessionRef.current;
    if (!session) return;
    sessionRef.current = null;
    session.controller.abort();
    session.output.dispose();
    setBusy(false);
    if (announce) setStatus('Speech generation stopped. No audio was saved.');
  }

  async function generate(input = speechInput, autoplay = false) {
    if (sessionRef.current || needsSpeakerSelection || !input || apiToken.length < 32) return;
    clearAudio();
    timing.current = createSpeechOutputTiming();
    setError('');
    setBusy(true);
    setStatus('Starting local speech generation…');
    const controller = new AbortController();
    const output = createLocalSpeechOutput({ apiToken, onProgress: progress => {
      if (sessionRef.current?.controller === controller && !controller.signal.aborted) setStatus(progressLabel(progress));
    } });
    const session = { controller, output };
    sessionRef.current = session;
    try {
      const generated = await output.synthesize(input, controller.signal);
      if (sessionRef.current !== session || controller.signal.aborted) {
        generated.samples.fill(0);
        return;
      }
      let wav: ArrayBuffer;
      try { wav = encodePcm16Wav(generated.samples, generated.sampleRate); }
      finally { generated.samples.fill(0); }
      let url: string;
      try { url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' })); }
      finally { new Uint8Array(wav).fill(0); }
      audioUrlRef.current = url;
      playWhenReady.current = autoplay;
      timing.current?.ready();
      setTimingResult(timing.current?.snapshot() ?? null);
      setAudioUrl(url);
      setStatus(autoplay ? 'Speech is ready for playback.' : 'Speech is ready. Press play when you are ready.');
    } catch (problem) {
      if (sessionRef.current === session && !controller.signal.aborted) {
        stopSequence();
        setError(problem instanceof Error ? problem.message : 'Local speech generation failed.');
        setStatus('');
      }
    } finally {
      output.dispose();
      if (sessionRef.current === session) sessionRef.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  useLayoutEffect(() => {
    // A changed answer or connection must never retain audio from the old one.
    resetRepeat();
    setPlaybackSpeed(1);
    timing.current = null; setTimingResult(null);
    setBusy(false); setStatus(''); setError(''); setAudioUrl(null); setSectionIndex(0); setSectionNumber('1'); setSequenceActive(false); setSequencePaused(false);
    const release = () => {
      timing.current = null;
      sequenceRef.current = null; playWhenReady.current = false;
      const session = sessionRef.current;
      sessionRef.current = null;
      releaseSpeechOutput({ session, player: audioRef.current, url: audioUrlRef.current,
        stopped: localSpeechPlayback.stopped, revoke: url => URL.revokeObjectURL(url) });
      audioRef.current = null;
      audioUrlRef.current = null;
    };
    const onHidden = () => {
      if (document.visibilityState !== 'hidden') return;
      const hadAudio = !!sessionRef.current || !!audioUrlRef.current;
      resetRepeat();
      release();
      if (hadAudio) { setBusy(false); setAudioUrl(null); setSequenceActive(false); setSequencePaused(false); setTimingResult(null); setError(''); setStatus('Local speech stopped and audio discarded when this page was hidden.'); }
    };
    const onPageHide = () => {
      resetRepeat();
      release();
      setBusy(false); setAudioUrl(null); setSequenceActive(false); setSequencePaused(false); setTimingResult(null); setError(''); setStatus('');
    };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onPageHide);
      release();
    };
  }, [text, apiToken]);

  return <div className="local-speech-output" aria-label="Read this answer aloud">
    {sections.length > 0 && <div className="local-speech-section">
      {sections.length <= 40 ? <label>Answer section <select value={sectionIndex} onChange={event => selectSection(Number(event.target.value))}>
        {sections.map((section, index) => <option key={index} value={index}>Section {index + 1} of {sections.length} · {section.slice(0, 45).replace(/\s+/gu, ' ')}{section.length > 45 ? '…' : ''}</option>)}
      </select></label> : <form className="local-speech-section-jump" onSubmit={event => {
        event.preventDefault(); const next = Number(sectionNumber);
        if (Number.isSafeInteger(next) && next >= 1 && next <= sections.length) selectSection(next - 1);
      }}>
        <label>Section number of {sections.length} <input type="number" min={1} max={sections.length} step={1} required
          value={sectionNumber} onChange={event => setSectionNumber(event.target.value)} /></label>
        <Button type="submit" variant="outline" size="sm">Go to section</Button>
        <span className="local-speech-status">Section {sectionIndex + 1} of {sections.length} · {selectedSection?.slice(0, 45).replace(/\s+/gu, ' ')}…</span>
      </form>}
      <div className="local-speech-section-navigation" aria-label="Section navigation">
        <Button variant="outline" size="sm" type="button" disabled={sectionIndex === 0} onClick={() => selectSection(sectionIndex - 1)}>Previous section</Button>
        <Button variant="outline" size="sm" type="button" disabled={sectionIndex >= sections.length - 1} onClick={() => selectSection(sectionIndex + 1)}>Next section</Button>
      </div>
      <span className="local-speech-status">This answer is long. Choose a section to read locally.</span>
      <Button type="button" variant="outline" size="sm" disabled={busy || !sections.length || needsSpeakerSelection || apiToken.length < 32}
        onClick={() => {
          if (sequenceRef.current !== null || sessionRef.current) return;
          sequenceRef.current = sectionIndex; setSequenceActive(true);
          void generate(sections[sectionIndex], true);
        }}>Read remaining sections in sequence</Button>
    </div>}
    {sequenceActive && <Button type="button" variant="outline" size="sm" onClick={() => {
      stopSequence(); stopGeneration(false); clearAudio(); setStatus('Section playback stopped and audio discarded.');
    }}>Stop section sequence</Button>}
    {sequenceActive && sequencePaused && <Button type="button" variant="outline" size="sm" onClick={() => void resumeSequence()}>
      Resume section sequence</Button>}
    {!audioUrl && <Button variant="ghost" size="sm" type="button" data-local-speech-output
      aria-label={busy ? 'Stop local speech generation' : 'Read this answer aloud'} disabled={!speechInput || apiToken.length < 32 || needsSpeakerSelection}
      onClick={() => { if (busy) { stopSequence(); stopGeneration(); } else void generate(); }}>
      {busy ? <><Square aria-hidden="true" /><span>Stop</span></> : <><Volume2 aria-hidden="true" /><span>Read aloud</span></>}
    </Button>}
    {busy && <span className="local-speech-status" role="status" aria-live="polite"><LoaderCircle className="local-speech-spinner" aria-hidden="true" />{status}</span>}
    {!busy && status && <span className="local-speech-status" role="status" aria-live="polite">{status}</span>}
    {error && <div className="local-speech-error" role="alert">{error}{/unavailable/i.test(error) && <small>One-time setup on the ECHA host: <code>pnpm --dir web exec node scripts/install-local-tts.mjs</code></small>}</div>}
    {tooLong && !sections.length && <span className="local-speech-status">This answer is too large to prepare for local speech.</span>}
    {audioUrl && <div className="local-speech-player">
      <audio key={audioUrl} ref={audioRef} controls={routedUrl === audioUrl} preload="metadata" src={audioUrl} aria-label="Generated speech for this ECHA answer"
        onRateChange={event => {
          const player = event.currentTarget, speed = speechPlaybackSpeed(player.playbackRate);
          if (speed !== null) setPlaybackSpeed(speed);
          else applySpeechPlaybackSpeed(player, playbackSpeed);
        }}
        onLoadedMetadata={event => {
          const duration = event.currentTarget.duration;
          if (Number.isFinite(duration) && duration >= .25) {
            setAudioDuration(duration); setRepeatEnd((Math.floor(duration * 1000) / 1000).toString());
          }
        }}
        onPlay={event => {
          localSpeechPlayback.start(event.currentTarget);
          if (!event.currentTarget.paused) {
            setSequencePaused(false);
            timing.current?.played(); setTimingResult(timing.current?.snapshot() ?? null);
          }
        }}
        onPause={event => {
          localSpeechPlayback.stopped(event.currentTarget);
          if (audioRef.current === event.currentTarget && !event.currentTarget.ended && sequenceRef.current !== null) {
            setSequencePaused(true); setStatus('Section sequence paused. Resume when ready.');
          }
        }}
        onEnded={event => {
          localSpeechPlayback.stopped(event.currentTarget);
          if (audioRef.current !== event.currentTarget) return;
          if (repeatRef.current) {
            const player = event.currentTarget; player.currentTime = repeatRef.current.start;
            void player.play().catch(() => setStatus('Repeat playback was blocked. Press play to continue.')); return;
          }
          const current = sequenceRef.current;
          if (current === null || current !== sectionIndex) return;
          const next = nextSpeechSection(current, sectionIndex, sections.length);
          if (next === null) { stopSequence(); setStatus('All remaining sections have been read.'); return; }
          sequenceRef.current = next; setSectionIndex(next); setSectionNumber(String(next + 1));
          void generate(sections[next], true);
        }} />
      <label className="local-speech-speed">Playback speed <select value={playbackSpeed} onChange={event => {
        const speed = speechPlaybackSpeed(event.target.value);
        if (speed !== null) setPlaybackSpeed(speed);
      }}>{SPEECH_PLAYBACK_SPEEDS.map(speed => <option key={speed} value={speed}>{speed}×{speed === 1 ? ' (normal)' : ''}</option>)}</select></label>
      {audioDuration !== null && <details className="local-speech-privacy" onToggle={event => {
        if (!event.currentTarget.open) { repeatRef.current = null; setRepeatRange(null); }
      }}><summary>Repeat a passage</summary>
        <div className="local-speech-repeat">
          <label>Start in seconds <input type="number" min="0" max={audioDuration} step="0.001" value={repeatStart} disabled={!!repeatRange} onChange={event => setRepeatStart(event.target.value)} /></label>
          <label>End in seconds <input type="number" min="0" max={audioDuration} step="0.001" value={repeatEnd} disabled={!!repeatRange} onChange={event => setRepeatEnd(event.target.value)} /></label>
          {!validRepeat && <p role="status">Choose at least 0.25 seconds within this audio.</p>}
          <Button variant="outline" size="sm" disabled={!validRepeat && !repeatRange} onClick={() => {
            if (repeatRef.current) { repeatRef.current = null; setRepeatRange(null); return; }
            if (!validRepeat || !audioRef.current) return;
            stopSequence(); repeatRef.current = validRepeat; setRepeatRange(validRepeat);
            audioRef.current.currentTime = validRepeat.start;
          }}>{repeatRange ? 'Stop repeating' : 'Repeat selected passage'}</Button>
        </div>
      </details>}
      <a className="local-speech-download" href={audioUrl} download={tooLong ? `echa-speech-section-${sectionIndex + 1}.wav` : 'echa-speech.wav'}>
        <Download aria-hidden="true" /> Download WAV
      </a>
      <Button variant="ghost" size="sm" type="button" onClick={() => { stopSequence(); clearAudio(); setStatus('Generated audio discarded from this browser.'); }}>
        <Trash2 aria-hidden="true" /><span>Discard audio</span>
      </Button>
      <span className="local-speech-status" role="status">Generated on this device. Playback starts when you press play or explicitly start a section sequence. Audio stays in memory only.</span>
      {timingResult && <details className="local-speech-privacy"><summary>Speech output timing</summary>
        <p>Generation {timingResult.generationMs === null ? 'was not measured' : 'took ' + timingResult.generationMs + ' ms'}.
          {' '}{timingResult.requestToPlaybackMs === null ? 'Playback has not started.' : 'Playback started ' + timingResult.requestToPlaybackMs + ' ms after the request.'}</p>
      </details>}
    </div>}
    <details className="local-speech-privacy" onToggle={event => { if (event.currentTarget.open) void refreshSpeakers(); }}>
      <summary>Speaker settings</summary>
      <label>Audio output <select value={needsSpeakerSelection ? '' : speakerId ? 'device:' + speakerId : 'default'} disabled={busy || !!audioUrl} onChange={event => {
        const choice = event.target.value;
        const value = choice === 'default' ? '' : choice.startsWith('device:') ? choice.slice(7) : null;
        if (value === null || (value && !speakers.some(item => item.id === value))) return;
        speakerRequest.current++; speakerRef.current = value; setSpeakerId(value); setNeedsSpeakerSelection(false); setError('');
        setSpeakerStatus('Speaker selection updated.');
      }}>
        {needsSpeakerSelection && <option value="" disabled>Choose an output</option>}
        <option value="default">System default</option>
        {speakers.map(item => <option key={item.id} value={'device:' + item.id}>{item.label}</option>)}
      </select></label>
      <button type="button" onClick={() => void refreshSpeakers()}>Refresh speakers</button>
      {speakerStatus && <span role="status">{speakerStatus}</span>}
      <p>Output selection applies to this answer when the browser supports speaker routing. Discard generated audio to change its output.</p>
    </details>
    <details className="local-speech-privacy"><summary>Voice output privacy</summary><p>The answer is synthesized in a browser worker on this device. ECHA serves only the pinned model and voice files through its authenticated local API. The text and generated audio are not uploaded or stored by this feature.</p></details>
  </div>;
}
