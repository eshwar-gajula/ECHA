import { useEffect, useRef, useState } from 'react';
import type { createApi } from '../api';
import type { ProjectImageAsset } from '../project-image-assets';
import { Button } from './button';
import { imageObservationMemoryContent, type ImageObservation } from '../image-observation-memory';

type Client = Pick<ReturnType<typeof createApi>, 'createMemory'>;
type Observation = ImageObservation;

export function ImageObservationMemory({ projectId, image, result, client }: {
  projectId: string; image: ProjectImageAsset; result: Observation; client: Client;
}) {
  return <ReviewNote key={`${projectId}:${image.id}:${result.model}:${result.providerId}:${result.text}`} {...{ projectId, image, result, client }} />;
}

function ReviewNote({ projectId, image, result, client }: { projectId: string; image: ProjectImageAsset; result: Observation; client: Client }) {
  const [open, setOpen] = useState(false), [text, setText] = useState(result.text.slice(0, 3500));
  const [consent, setConsent] = useState(false), [busy, setBusy] = useState(false), [status, setStatus] = useState('');
  const operation = useRef<AbortController | null>(null);
  const content = imageObservationMemoryContent(image, result, text);
  useEffect(() => () => { operation.current?.abort(); operation.current = null; }, []);
  async function save() {
    if (!content || !consent || operation.current || image.projectId !== projectId) return;
    const controller = new AbortController(); operation.current = controller; setBusy(true); setStatus('');
    try {
      const memory = await client.createMemory(projectId, content, controller.signal);
      if (controller.signal.aborted) return;
      if (memory.projectId !== projectId || memory.content !== content || !memory.id) throw new Error('Invalid response');
      setStatus('Reviewed note saved to project memory.'); setConsent(false); setOpen(false);
    } catch {
      if (!controller.signal.aborted) { setStatus('Could not confirm the save. Check project memory before retrying.'); setConsent(false); }
    } finally { if (operation.current === controller) { operation.current = null; setBusy(false); } }
  }
  return <div className="image-observation-memory">
    {!open && !status.startsWith('Reviewed note saved') && <Button variant="outline" onClick={() => { setOpen(true); setStatus(''); }}>Review for project memory</Button>}
    {open && <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <fieldset disabled={busy}>
        <legend>Review memory note</legend>
        <p>Only save details you have checked. Image identifiers and local model provenance will be included.</p>
        {result.text.length > 3500 && <p>The draft was shortened to fit the memory limit. Review it before saving.</p>}
        <label>Observation to remember <textarea value={text} maxLength={3500} onChange={event => { setText(event.target.value); setConsent(false); setStatus(''); }} /></label>
        <label><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} /> I have reviewed this note and want to save it to this project.</label>
      </fieldset>
      {!content && <p role="alert">Enter a valid observation within the memory size limit.</p>}
      <Button type="submit" disabled={busy || !consent || !content}>{busy ? 'Saving…' : 'Save reviewed note'}</Button>{' '}
      <Button variant="outline" disabled={busy} onClick={() => { setOpen(false); setConsent(false); setStatus(''); }}>Cancel review</Button>
    </form>}
    {status && <p role="status">{status}</p>}
  </div>;
}
