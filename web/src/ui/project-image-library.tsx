import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { createProjectImageAssetsClient, ProjectImageAsset } from '../project-image-assets';
import { readProjectImageReference } from '../project-image-reference';
import type { createApi } from '../api';
import { Button } from './button';
import { ProjectImageAnalysis } from './project-image-analysis';
import { ProjectImageCompare } from './project-image-compare';

type Client = ReturnType<typeof createProjectImageAssetsClient>;
type LibraryClient = Client & Pick<ReturnType<typeof createApi>, 'visionModels' | 'analyzeProjectImage' | 'createMemory'>;
const key = (project: string) => ['project-image-assets', project] as const;

/** Save an explicitly reviewed result without retaining its generation prompt. */
export function SaveProjectImage({ projectId, image, client }: { projectId: string; image: Blob; client: Client }) {
  const query = useQueryClient();
  const [title, setTitle] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const request = useRef<{ title: string; key: string } | null>(null);
  useEffect(() => () => { operation.current?.abort(); operation.current = null; }, []);
  async function save() {
    const name = title.trim();
    if (!name || name.length > 100 || operation.current) return;
    const current = new AbortController(); operation.current = current; setBusy(true); setStatus('');
    if (request.current?.title !== name) request.current = { title: name, key: crypto.randomUUID() };
    try {
      await client.saveProjectImage(projectId, image, name, request.current.key, current.signal);
      if (current.signal.aborted) return;
      setStatus('Image saved to the project library.');
      void query.invalidateQueries({ queryKey: key(projectId) });
    } catch {
      if (!current.signal.aborted) setStatus('Could not confirm the save. Retry with the same title to recover the result.');
    } finally { if (operation.current === current) { operation.current = null; setBusy(false); } }
  }
  return <form className="project-image-save" onSubmit={event => { event.preventDefault(); void save(); }}>
    <label>Project image title <input value={title} maxLength={100} disabled={busy || status === 'Image saved to the project library.'}
      onChange={event => { setTitle(event.target.value); setStatus(''); }} required /></label>
    <Button type="submit" variant="outline" disabled={busy || !title.trim() || status === 'Image saved to the project library.'}>{busy ? 'Saving…' : 'Save to project'}</Button>
    {status && <p role="status">{status}</p>}
  </form>;
}

export function ProjectImageLibrary({ projectId, client }: { projectId: string; client: LibraryClient }) {
  return <ImageLibrary key={projectId} projectId={projectId} client={client} />;
}
function ImageLibrary({ projectId, client }: { projectId: string; client: LibraryClient }) {
  const query = useQueryClient();
  const list = useQuery({ queryKey: key(projectId), queryFn: ({ signal }) => client.listProjectImages(projectId, signal) });
  const [selected, setSelected] = useState<ProjectImageAsset | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const currentUrl = useRef<string | null>(null);
  function clear() {
    pending.current?.abort(); pending.current = null;
    if (currentUrl.current) URL.revokeObjectURL(currentUrl.current);
    currentUrl.current = null; setUrl(null);
  }
  useEffect(() => () => {
    pending.current?.abort();
    if (currentUrl.current) URL.revokeObjectURL(currentUrl.current);
  }, []);
  async function open(item: ProjectImageAsset) {
    clear(); const operation = new AbortController(); pending.current = operation;
    setSelected(item); setConfirm(false); setBusy(true); setStatus('');
    try {
      const blob = await client.readProjectImage(projectId, item.id, operation.signal);
      const verified = await readProjectImageReference(blob, item, operation.signal);
      if (operation.signal.aborted || pending.current !== operation) return;
      const next = URL.createObjectURL(verified); currentUrl.current = next; setUrl(next);
    } catch { if (!operation.signal.aborted) setStatus('Could not verify this saved image. Refresh the library and try again.'); }
    finally { if (pending.current === operation) { pending.current = null; setBusy(false); } }
  }
  async function remove() {
    if (!selected || pending.current) return;
    const operation = new AbortController(); pending.current = operation; setBusy(true); setStatus('');
    try {
      await client.deleteProjectImage(projectId, selected.id, operation.signal);
      if (operation.signal.aborted) return;
      clear(); setSelected(null); setConfirm(false); setStatus('Image deleted.');
      void query.invalidateQueries({ queryKey: key(projectId) });
    } catch { if (!operation.signal.aborted) setStatus('Could not confirm deletion. Refresh the library to check.'); }
    finally { if (pending.current === operation) pending.current = null; if (!operation.signal.aborted || !pending.current) setBusy(false); }
  }
  return <section className="project-image-library" aria-labelledby="project-image-library-title">
    <h2 id="project-image-library-title">Project image library</h2>
    <p>Images saved to this project remain available after reopening ECHA.</p>
    {list.isLoading && <p role="status">Loading images…</p>}
    {list.isError && <p role="alert">Could not load images. <Button variant="outline" onClick={() => void list.refetch()}>Retry</Button></p>}
    {list.data?.length === 0 && <p>No saved images yet.</p>}
    <ul>{list.data?.map(item => <li key={item.id}><Button variant="outline" onClick={() => void open(item)}>
      {item.title} · {item.width} × {item.height}</Button></li>)}</ul>
    {list.data && <ProjectImageCompare projectId={projectId} client={client} assets={list.data} />}
    {selected && <div><h3>{selected.title}</h3>
      {url && <><img src={url} alt={selected.title} /><a href={url} download="echa-project-image.png">Download PNG</a></>}
      {url && <ProjectImageAnalysis projectId={projectId} image={selected} client={client} />}
      <Button variant="outline" disabled={busy} onClick={() => { clear(); setSelected(null); setConfirm(false); setStatus(''); }}>Close preview</Button>
      {!confirm ? <Button variant="outline" disabled={busy} onClick={() => setConfirm(true)}>Delete image</Button> :
        <><p>Delete this image from the project library?</p><Button variant="destructive" disabled={busy} onClick={() => void remove()}>Confirm deletion</Button>{' '}
          <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>Cancel</Button></>}
    </div>}
    {status && <p role="status">{status}</p>}
  </section>;
}
