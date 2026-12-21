import { useEffect, useRef, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { FileText } from 'lucide-react';
import type { createApi, StoredAttachment } from '../api';
import { projectAttachmentsQueryOptions, type ProjectAttachment } from '../project-attachments';
import { Button } from './button';

export function ProjectAttachmentsPanel({ client, projectId, onOpenMessage }: {
  client: ReturnType<typeof createApi> | null; projectId: string;
  onOpenMessage: (attachment: ProjectAttachment) => void;
}) {
  const query = useInfiniteQuery(projectAttachmentsQueryOptions(client, projectId));
  const [preview, setPreview] = useState<StoredAttachment | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => { pending.current?.abort(); }, []);
  async function open(attachment: ProjectAttachment) {
    if (attachment.messageId) { onOpenMessage(attachment); return; }
    if (!client) return;
    pending.current?.abort();
    const controller = new AbortController(); pending.current = controller;
    setBusy(true); setError(''); setPreview(null);
    try {
      const { attachment: stored } = await client.getAttachment(projectId, attachment.conversationId, attachment.id, controller.signal);
      if (controller.signal.aborted) return;
      if (stored.id !== attachment.id || stored.projectId !== projectId || stored.conversationId !== attachment.conversationId ||
          stored.sha256 !== attachment.sha256) throw new Error('Attachment changed');
      setPreview(stored);
    } catch {
      if (!controller.signal.aborted) setError('Could not open this attachment. Refresh the list and try again.');
    } finally { if (pending.current === controller) { pending.current = null; if (!controller.signal.aborted) setBusy(false); } }
  }
  const rows = query.data?.pages.flatMap(page => page.attachments) ?? [];
  return <section className="project-content-panel" aria-labelledby="project-attachments-title">
    <header className="project-content-heading"><FileText aria-hidden="true" /><h4 id="project-attachments-title">Conversation files</h4>
      <span>{query.isLoading ? '…' : query.isError && !rows.length ? 'Unavailable' : `${rows.length}${query.hasNextPage ? '+' : ''}`}</span></header>
    <p className="project-content-note">Saved files from active and archived conversations. Temporary and deleted chats are excluded.</p>
    {query.isLoading && <p role="status">Loading project files…</p>}
    {query.isError && <div className="project-content-error"><p role="alert">Could not load project files.</p>
      <Button variant="outline" size="sm" onClick={() => void query.refetch()}>Try again</Button></div>}
    {!query.isLoading && !query.isError && !rows.length && <p className="project-content-state" role="status">No saved conversation files yet.</p>}
    {rows.length > 0 && <div className="project-source-scroll" role="region" tabIndex={0} aria-label="Scrollable conversation files">
      <ul className="project-content-list">{rows.map(row => <li key={row.id}>
        <button type="button" className="project-content-row" disabled={!client} aria-label={`Open conversation file: ${row.name}`} onClick={() => void open(row)}>
          <span><strong>{row.name}</strong><small>{row.format.toUpperCase()} · {row.byteLength.toLocaleString()} bytes · {row.conversationView}
            {row.messageId ? '' : ' · awaiting message'}</small></span>
        </button></li>)}</ul>
    </div>}
    {query.hasNextPage && <Button variant="outline" size="sm" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
      {query.isFetchingNextPage ? 'Loading files…' : 'Load more files'}</Button>}
    {busy && <p role="status">Loading attachment preview…</p>}
    {error && <p role="alert">{error}</p>}
    {preview && <section aria-label="Project file preview"><h5>{preview.name}</h5>
      {preview.chunks.length ? <pre>{preview.chunks[0]?.text.slice(0, 2400)}</pre> : <p>No extracted text is available.</p>}
      <Button variant="outline" size="sm" onClick={() => setPreview(null)}>Close preview</Button></section>}
  </section>;
}
