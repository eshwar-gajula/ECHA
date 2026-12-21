import { useEffect, useRef, useState } from 'react';
import type { createProjectImageAssetsClient, ProjectImageAsset } from '../project-image-assets';
import { projectImageAttachment } from '../project-image-attachment';
import { Button } from './button';

type Client = ReturnType<typeof createProjectImageAssetsClient>;

/** The parent keys this picker by conversation visit. A selection only stages a file. */
export function ProjectImageAttachmentPicker({ projectId, client, disabled, onStage }: {
  projectId: string; client: Client; disabled: boolean; onStage: (file: File) => boolean;
}) {
  const [open, setOpen] = useState(false);
  const [images, setImages] = useState<ProjectImageAsset[]>([]);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const selection = useRef<AbortController | null>(null);
  const disabledRef = useRef(disabled); disabledRef.current = disabled;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true); setError(''); setImages([]);
    client.listProjectImages(projectId, controller.signal).then(items => {
      if (!controller.signal.aborted) setImages(items);
    }).catch(() => { if (!controller.signal.aborted) setError('Could not load project images.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [client, projectId, open, revision]);
  useEffect(() => () => { selection.current?.abort(); selection.current = null; }, []);
  useEffect(() => {
    if (disabled) { selection.current?.abort(); selection.current = null; setLoading(false); }
  }, [disabled]);
  function toggle(next: boolean) {
    if (!next) { selection.current?.abort(); selection.current = null; setLoading(false); setStatus(''); }
    setOpen(next);
  }
  async function attach(item: ProjectImageAsset) {
    if (disabledRef.current || selection.current || item.projectId !== projectId) return;
    const controller = new AbortController(); selection.current = controller;
    setLoading(true); setError(''); setStatus('');
    try {
      const blob = await client.readProjectImage(projectId, item.id, controller.signal);
      const file = await projectImageAttachment(blob, item, controller.signal);
      if (controller.signal.aborted || selection.current !== controller || disabledRef.current) return;
      if (onStage(file)) { setStatus('Image added to the message. Review it before sending.'); setOpen(false); }
      else setError('The image could not be added. Check the message attachment limit.');
    } catch (error) { if (!controller.signal.aborted) setError(error instanceof Error && error.message.includes('attachment limit')
      ? 'This image exceeds the 2 MB chat attachment limit. Resize it before attaching.' : 'Could not load or verify the selected image.'); }
    finally { if (selection.current === controller) { selection.current = null; setLoading(false); } }
  }
  return <section className="composer-media-capture" aria-label="Attach a saved project image">
    <Button type="button" variant="outline" disabled={disabled && !open} aria-expanded={open} onClick={() => toggle(!open)}>
      {open ? 'Close project images' : 'Choose project image'}
    </Button>
    {open && <div>
      <p>Choose an image to add to this message. It is uploaded with your message when you send it.</p>
      {loading && <p role="status">Loading project images…</p>}
      {error && <p role="alert">{error} <Button type="button" variant="outline" onClick={() => setRevision(value => value + 1)}>Refresh images</Button></p>}
      {!loading && !error && images.length === 0 && <p>No saved images in this project.</p>}
      <ul aria-label="Saved project images">{images.map(item => <li key={item.id}>
        <Button type="button" variant="outline" disabled={disabled || loading} onClick={() => void attach(item)}>
          Attach {item.title} · {item.width} × {item.height}
        </Button></li>)}</ul>
    </div>}
    {status && <p role="status">{status}</p>}
  </section>;
}
