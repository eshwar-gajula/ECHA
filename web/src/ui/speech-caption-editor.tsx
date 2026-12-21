import { useState } from 'react';
import { captionDrafts, reviewedSpeechCaptions, type SpeechCaption } from '../voice/speech-captions';
import { Button } from './button';

/** Edit a local copy of recognition cues. Invalid drafts can never be exported. */
export function SpeechCaptionEditor({ cues, duration, onDownload }: {
  cues: SpeechCaption[]; duration: number; onDownload: (cues: SpeechCaption[]) => void;
}) {
  const [drafts, setDrafts] = useState(() => captionDrafts(cues, duration));
  const reviewed = reviewedSpeechCaptions(drafts, duration);
  function update(index: number, field: 'text' | 'start' | 'end', value: string) {
    setDrafts(current => current.map((draft, i) => i === index ? { ...draft, [field]: value } : draft));
  }
  return <details className="speech-caption-editor">
    <summary>Edit caption text and timing</summary>
    <p>Times are seconds from the start of the selected audio. Cues must not overlap.</p>
    <div className="speech-caption-cues">{drafts.map((draft, index) => <fieldset key={index}>
      <legend>Caption {index + 1}</legend>
      <label>Text <textarea value={draft.text} maxLength={16_000} onChange={event => update(index, 'text', event.target.value)} /></label>
      <label>Start in seconds <input type="number" min="0" max={duration} step="0.001" value={draft.start} onChange={event => update(index, 'start', event.target.value)} /></label>
      <label>End in seconds <input type="number" min="0" max={duration} step="0.001" value={draft.end} onChange={event => update(index, 'end', event.target.value)} /></label>
    </fieldset>)}</div>
    {!reviewed && <p role="alert">Check caption text and times. Each cue must fit within the audio and follow the previous cue.</p>}
    <Button variant="outline" disabled={!reviewed} onClick={() => { if (reviewed) onDownload(reviewed); }}>Download edited captions (VTT)</Button>
    <Button variant="ghost" onClick={() => setDrafts(captionDrafts(cues, duration))}>Reset caption edits</Button>
  </details>;
}
