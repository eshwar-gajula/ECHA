import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ProjectArtifact } from '../api';
import { Button } from './button';

export function validNewArtifactDocument(title: string, content: string): boolean {
  return /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,59}$/u.test(title) && title === title.trim() &&
    Boolean(content.trim()) && !content.includes('\0') && new TextEncoder().encode(content).byteLength <= 250_000 &&
    !/[\uD800-\uDFFF]/u.test(content);
}

export function ArtifactDocumentCreate({ projectId, create, onOpen }: {
  projectId: string;
  create: (title: string, content: string, key: string, signal: AbortSignal) => Promise<ProjectArtifact>;
  onOpen: (artifact: ProjectArtifact, trigger: HTMLButtonElement) => void;
}) {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [created, setCreated] = useState<ProjectArtifact | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const operation = useRef<AbortController | null>(null);
  const retry = useRef<{ fingerprint: string; key: string } | null>(null);
  useEffect(() => () => { operation.current?.abort(); operation.current = null; }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!validNewArtifactDocument(title, content) || operation.current) return;
    const fingerprint = JSON.stringify([projectId, title, content]);
    if (retry.current?.fingerprint !== fingerprint) retry.current = { fingerprint, key: crypto.randomUUID() };
    const controller = new AbortController(); operation.current = controller;
    setBusy(true); setError(''); setCreated(null);
    try {
      const artifact = await create(title, content, retry.current.key, controller.signal);
      if (controller.signal.aborted || operation.current !== controller) return;
      if (artifact.projectId !== projectId || artifact.conversationId !== null || artifact.sourceMessageId !== null) throw new Error('INVALID_SCOPE');
      setCreated(artifact); setTitle(''); setContent(''); retry.current = null;
    } catch {
      if (!controller.signal.aborted && operation.current === controller) setError('Could not confirm document creation. Retry to reuse the same request.');
    } finally {
      if (operation.current === controller) { operation.current = null; setBusy(false); }
    }
  }
  return <form onSubmit={event => void submit(event)} aria-label="Create project document">
    <fieldset disabled={busy}>
      <legend>New Markdown document</legend>
      <label>Document title<input value={title} maxLength={60} onChange={event => { setTitle(event.target.value); setCreated(null); }} /></label>
      <label>Document body<textarea value={content} maxLength={250_000} rows={6}
        onChange={event => { setContent(event.target.value); setCreated(null); }} /></label>
      <p>Use Markdown for headings, tables and code. The document can be edited and exported after creation.</p>
      <Button type="submit" disabled={!validNewArtifactDocument(title, content)}>{busy ? 'Creating document…' : 'Create document'}</Button>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    {created && <p role="status">Document saved. <Button type="button" variant="outline" onClick={event => onOpen(created, event.currentTarget)}>Open created document</Button></p>}
  </form>;
}
