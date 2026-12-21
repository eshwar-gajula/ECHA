import { useEffect, useId, useRef, useState } from 'react';
import { captionDrafts, MAX_CAPTION_IMPORT_BYTES, parseSpeechWebVtt, reviewedSpeechCaptions, type SpeechCaption } from '../voice/speech-captions';
import { localSpeechPlayback } from '../voice/speech-playback';
import { Button } from './button';

/** Edit a local copy of recognition cues. Invalid drafts can never be exported. */
export function SpeechCaptionEditor({ cues, duration, sourceUrl, sourceOffset, onDownload }: {
  cues: SpeechCaption[]; duration: number; sourceUrl: string; sourceOffset: number; onDownload: (cues: SpeechCaption[]) => void;
}) {
  const [drafts, setDrafts] = useState(() => captionDrafts(cues, duration));
  const id = useId(), input = useRef<HTMLInputElement>(null), selection = useRef(0);
  const [importStatus, setImportStatus] = useState('');
  const [importError, setImportError] = useState('');
  const reviewed = reviewedSpeechCaptions(drafts, duration);
  const player = useRef<HTMLAudioElement>(null);
  const active = useRef<{ end: number; frame: number } | null>(null);
  const [playing, setPlaying] = useState<number | null>(null);
  const [playStatus, setPlayStatus] = useState('');
  function stop() {
    if (active.current) cancelAnimationFrame(active.current.frame);
    active.current = null;
    if (player.current) { player.current.pause(); localSpeechPlayback.stopped(player.current); }
    setPlaying(null);
  }
  useEffect(() => {
    const audio = player.current;
    const release = () => {
      selection.current++;
      if (active.current) cancelAnimationFrame(active.current.frame);
      active.current = null;
      if (audio) { audio.pause(); localSpeechPlayback.stopped(audio); }
    };
    const hidden = () => { if (document.visibilityState !== 'visible') { release(); setPlaying(null); } };
    document.addEventListener('visibilitychange', hidden); window.addEventListener('pagehide', release);
    return () => { selection.current++; document.removeEventListener('visibilitychange', hidden); window.removeEventListener('pagehide', release); release(); };
  }, [sourceUrl, sourceOffset]);
  async function importCaptions(file: File | undefined) {
    const current = ++selection.current;
    stop(); setImportStatus(''); setImportError('');
    if (!file) return;
    try {
      if (!/\.vtt$/iu.test(file.name) || file.size < 6 || file.size > MAX_CAPTION_IMPORT_BYTES ||
          !['', 'text/vtt', 'application/octet-stream'].includes(file.type.toLowerCase().split(';')[0]!)) throw new Error('INVALID');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (selection.current !== current) return;
      const imported = parseSpeechWebVtt(text, duration);
      if (!imported) throw new Error('INVALID');
      setDrafts(captionDrafts(imported, duration)); setPlayStatus('');
      setImportStatus('Captions imported into the editor. Review them before downloading.');
    } catch {
      if (selection.current === current) setImportError('Choose a plain WebVTT file up to 256 KiB with ordered, non-overlapping cues within this audio.');
    } finally { if (selection.current === current && input.current) input.current.value = ''; }
  }
  function audition(index: number) {
    const cue = reviewed?.[index], audio = player.current;
    if (!cue || !audio) return;
    if (playing === index) { stop(); setPlayStatus('Caption playback stopped.'); return; }
    stop();
    const start = sourceOffset + cue.timestamp[0], end = sourceOffset + cue.timestamp[1];
    if (!Number.isFinite(audio.duration) || start < 0 || end > audio.duration + .001) {
      setPlayStatus('Audio metadata is unavailable or the cue is outside the source.'); return;
    }
    try { audio.currentTime = start; } catch { setPlayStatus('This cue could not be seeked.'); return; }
    const session = { end, frame: 0 }; active.current = session; setPlaying(index); setPlayStatus(`Playing caption ${index + 1}.`);
    const tick = () => {
      if (active.current !== session) return;
      if (audio.currentTime >= end || audio.ended) { stop(); setPlayStatus('Caption playback finished.'); return; }
      session.frame = requestAnimationFrame(tick);
    };
    session.frame = requestAnimationFrame(tick);
    void audio.play().catch(() => {
      if (active.current === session) { stop(); setPlayStatus('Caption playback could not start.'); }
    });
  }
  function update(index: number, field: 'text' | 'start' | 'end', value: string) {
    selection.current++;
    stop(); setPlayStatus('');
    setDrafts(current => current.map((draft, i) => i === index ? { ...draft, [field]: value } : draft));
  }
  return <details className="speech-caption-editor">
    <summary>Edit caption text and timing</summary>
    <p>Times are seconds from the start of the selected audio. Cues must not overlap.</p>
    <label htmlFor={id + '-import'}>Import edited captions (VTT, up to 256 KiB)</label>
    <input ref={input} id={id + '-import'} type="file" accept=".vtt,text/vtt" onChange={event => void importCaptions(event.target.files?.[0])} />
    {importStatus && <p role="status">{importStatus}</p>}{importError && <p role="alert">{importError}</p>}
    <audio ref={player} src={sourceUrl} preload="metadata" hidden
      onPlay={event => localSpeechPlayback.start(event.currentTarget)}
      onPause={event => {
        localSpeechPlayback.stopped(event.currentTarget);
        if (event.currentTarget.paused && active.current) { stop(); setPlayStatus('Caption playback stopped.'); }
      }}
      onError={() => { stop(); setPlayStatus('The local audio could not be played.'); }}
      onEnded={() => { stop(); setPlayStatus('Caption playback finished.'); }} />
    <div className="speech-caption-cues">{drafts.map((draft, index) => <fieldset key={index}>
      <legend>Caption {index + 1}</legend>
      <label>Text <textarea value={draft.text} maxLength={16_000} onChange={event => update(index, 'text', event.target.value)} /></label>
      <label>Start in seconds <input type="number" min="0" max={duration} step="0.001" value={draft.start} onChange={event => update(index, 'start', event.target.value)} /></label>
      <label>End in seconds <input type="number" min="0" max={duration} step="0.001" value={draft.end} onChange={event => update(index, 'end', event.target.value)} /></label>
      <Button variant="outline" size="sm" disabled={!reviewed} onClick={() => audition(index)}>
        {playing === index ? `Stop caption ${index + 1}` : `Play caption ${index + 1}`}</Button>
    </fieldset>)}</div>
    {playStatus && <p role="status">{playStatus}</p>}
    {!reviewed && <p role="alert">Check caption text and times. Each cue must fit within the audio and follow the previous cue.</p>}
    <Button variant="outline" disabled={!reviewed} onClick={() => { if (reviewed) onDownload(reviewed); }}>Download edited captions (VTT)</Button>
    <Button variant="ghost" onClick={() => { selection.current++; stop(); setPlayStatus(''); setImportStatus(''); setImportError(''); setDrafts(captionDrafts(cues, duration)); }}>Reset caption edits</Button>
  </details>;
}
