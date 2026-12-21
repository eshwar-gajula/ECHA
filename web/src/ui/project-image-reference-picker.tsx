import { useEffect, useRef, useState } from 'react';
import type { createProjectImageAssetsClient, ProjectImageAsset } from '../project-image-assets';
import { readProjectImageReference } from '../project-image-reference';
import { Button } from './button';

type Client = ReturnType<typeof createProjectImageAssetsClient>;

/** Select a project-owned reference for an explicit image edit. */
export function ProjectImageReferencePicker({ projectId, client, disabled, onSelect, onPending, purpose = 'editing' }: {
  projectId: string; client: Client; disabled: boolean; onSelect: (image: Blob, title: string) => void; onPending: (pending: boolean) => void; purpose?: 'editing' | 'conversion';
}) {
  return <ReferencePicker key={projectId} {...{ projectId, client, disabled, onSelect, onPending, purpose }} />;
}

function ReferencePicker({ projectId, client, disabled, onSelect, onPending, purpose }: {
  projectId: string; client: Client; disabled: boolean; onSelect: (image: Blob, title: string) => void; onPending: (pending: boolean) => void; purpose: 'editing' | 'conversion';
}) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [images, setImages] = useState<ProjectImageAsset[] | null>(null);
  const [error, setError] = useState(''), [revision, setRevision] = useState(0);
  const selection = useRef<AbortController | null>(null);
  const disabledRef = useRef(disabled); disabledRef.current = disabled;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setImages(null); setError('');
    client.listProjectImages(projectId, controller.signal).then(items => {
      if (!controller.signal.aborted) setImages(items.filter(item => item.projectId === projectId));
    }).catch(() => { if (!controller.signal.aborted) { setImages([]); setError('Could not load project images.'); } });
    return () => controller.abort();
  }, [client, projectId, open, revision]);
  useEffect(() => () => { selection.current?.abort(); selection.current = null; }, []);
  useEffect(() => {
    if (disabled && selection.current) { selection.current.abort(); selection.current = null; setBusy(false); onPending(false); }
  }, [disabled, onPending]);
  function close() {
    selection.current?.abort(); selection.current = null; setBusy(false); onPending(false); setOpen(false); setError('');
  }
  async function select(image: ProjectImageAsset) {
    if (disabledRef.current || selection.current || image.projectId !== projectId) return;
    const controller = new AbortController(); selection.current = controller; setBusy(true); onPending(true); setError('');
    try {
      const blob = await client.readProjectImage(projectId, image.id, controller.signal);
      const verified = await readProjectImageReference(blob, image, controller.signal);
      if (controller.signal.aborted || selection.current !== controller || disabledRef.current) return;
      onSelect(verified, image.title); close();
    } catch {
      if (!controller.signal.aborted) setError('Could not verify this saved image. Refresh the list and try again.');
    } finally { if (selection.current === controller) { selection.current = null; setBusy(false); onPending(false); } }
  }
  return <div className="project-image-reference-picker">
    <Button type="button" variant="outline" disabled={disabled} aria-expanded={open} onClick={() => open ? close() : setOpen(true)}>
      {open ? 'Close saved references' : 'Choose saved reference'}
    </Button>
    {open && <div>
      <p>Select an image from this project. You can review it before sending it for {purpose}.</p>
      {(!images || busy) && <p role="status">{busy ? 'Verifying reference…' : 'Loading references…'}</p>}
      {error && <p role="alert">{error} <Button type="button" variant="outline" onClick={() => setRevision(value => value + 1)}>Refresh references</Button></p>}
      {images?.length === 0 && !error && <p>No saved project images.</p>}
      <ul aria-label="Saved reference images">{images?.map(image => <li key={image.id}>
        <Button type="button" variant="outline" disabled={disabled || busy} onClick={() => void select(image)}>
          Use {image.title} · {image.width} × {image.height}
        </Button>
      </li>)}</ul>
    </div>}
  </div>;
}
