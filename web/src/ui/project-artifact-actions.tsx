import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Download, Eye, FileText, Trash2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, type createApi, type ProjectArtifact, type ProjectArtifactMetadata } from '../api';
import { queryKeys } from '../query';
import { Button } from './button';

type ApiClient = ReturnType<typeof createApi>;
type Props = {
  client: ApiClient | null;
  projectId: string | null;
  conversationId: string;
  messageId: string;
  artifact: ProjectArtifactMetadata | null;
  artifactListUpdatedAt: number;
  disabled: boolean;
  onOpenWorkspace?: (id: string) => void;
};

const MarkdownRenderer = lazy(() => import('./markdown-view').then(module => ({ default: module.MarkdownRenderer })));

function artifactError(error: unknown): string {
  if (!(error instanceof ApiError)) return 'The artifact action failed. Check your connection and try again.';
  if (error.code === 'PROJECT_ARTIFACT_CONTENT_INVALID') return 'This answer cannot be saved as a text artifact.';
  if (error.code === 'PROJECT_ARTIFACT_NOT_FOUND') return 'This artifact is no longer available. Refresh the page to update the list.';
  if (error.code === 'ARTIFACT_TEMPORARY_CONVERSATION_FORBIDDEN') return 'Temporary conversations cannot be saved as project artifacts.';
  if (error.status === 401) return 'Your local ECHA session expired. Reconnect to continue.';
  if (error.status === 413) return 'This answer is larger than the supported artifact size.';
  return 'The artifact action failed. Try again.';
}

export function ProjectArtifactActions({ client, projectId, conversationId, messageId, artifact, artifactListUpdatedAt, disabled, onOpenWorkspace }: Props) {
  const queryClient = useQueryClient();
  const idempotencyKey = useRef('');
  const artifactListBaseline = useRef(artifactListUpdatedAt);
  const rootRef = useRef<HTMLDivElement>(null);
  const removeButtonRef = useRef<HTMLButtonElement>(null);
  const focusAfterRemoval = useRef(false);
  const [createdArtifact, setCreatedArtifact] = useState<ProjectArtifactMetadata | null>(null);
  const [preview, setPreview] = useState<ProjectArtifact | null>(null);
  const [busy, setBusy] = useState<'save' | 'preview' | 'download' | 'delete' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const savedArtifact = artifact ?? (createdArtifact?.sourceMessageId === messageId ? createdArtifact : null);

  useEffect(() => {
    if (!createdArtifact) return;
    if (artifact?.id === createdArtifact.id || artifactListUpdatedAt > artifactListBaseline.current) setCreatedArtifact(null);
  }, [artifact?.id, artifactListUpdatedAt, createdArtifact?.id]);

  useEffect(() => {
    if (!focusAfterRemoval.current || savedArtifact) return;
    focusAfterRemoval.current = false;
    rootRef.current?.querySelector<HTMLButtonElement>('[data-artifact-action="save"]')?.focus();
  }, [savedArtifact?.id]);

  async function saveArtifact() {
    if (!client || !projectId || disabled || busy) return;
    if (!idempotencyKey.current) idempotencyKey.current = crypto.randomUUID();
    artifactListBaseline.current = artifactListUpdatedAt;
    setBusy('save'); setError(''); setStatus('Saving the saved ECHA answer as a project artifact…');
    try {
      const result = await client.createProjectArtifactFromMessage(projectId, conversationId, messageId, idempotencyKey.current);
      setCreatedArtifact(result.artifact);
      setStatus('Saved to this project as a Markdown artifact.');
      await queryClient.invalidateQueries({ queryKey: queryKeys.artifacts(projectId) });
    } catch (problem) {
      setStatus(''); setError(artifactError(problem));
    } finally { setBusy(null); }
  }

  async function openPreview() {
    if (!client || !projectId || !savedArtifact || busy) return;
    setBusy('preview'); setError(''); setStatus('');
    try {
      const result = await client.getProjectArtifact(projectId, savedArtifact.id);
      setPreview(result.artifact);
    } catch (problem) { setError(artifactError(problem)); }
    finally { setBusy(null); }
  }

  async function downloadArtifact() {
    if (!client || !projectId || !savedArtifact || busy) return;
    setBusy('download'); setError(''); setStatus('');
    try {
      const result = await client.downloadProjectArtifact(projectId, savedArtifact.id);
      const url = URL.createObjectURL(result.blob);
      const link = document.createElement('a');
      link.href = url; link.download = result.fileName; link.hidden = true;
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setStatus('Download started.');
    } catch (problem) { setError(artifactError(problem)); }
    finally { setBusy(null); }
  }

  async function deleteArtifact() {
    if (!client || !projectId || !savedArtifact || disabled || busy || !confirmDelete) return;
    setBusy('delete'); setError(''); setStatus('');
    try {
      await client.deleteProjectArtifact(projectId, savedArtifact.id);
      focusAfterRemoval.current = true;
      setCreatedArtifact(null); setPreview(null); setConfirmDelete(false);
      setStatus('Artifact removed from this project.');
      await queryClient.invalidateQueries({ queryKey: queryKeys.artifacts(projectId) });
    } catch (problem) { setError(artifactError(problem)); }
    finally { setBusy(null); }
  }

  return <div ref={rootRef} className="project-artifact-actions" data-artifact-message={messageId}>
    {savedArtifact ? <>
      <span className="project-artifact-saved"><FileText aria-hidden="true" /> Saved · Markdown</span>
      {onOpenWorkspace && <Button className="project-artifact-button" variant="outline" size="sm" type="button"
        onClick={() => onOpenWorkspace(savedArtifact.id)}>Open in workspace panel</Button>}
      <Button className="project-artifact-button" variant="outline" size="sm" type="button"
        data-artifact-action="preview"
        aria-expanded={preview !== null} aria-controls={preview ? `artifact-preview-${savedArtifact.id}` : undefined}
        aria-busy={busy === 'preview'} disabled={!client || !projectId || busy !== null}
        onClick={() => preview ? setPreview(null) : void openPreview()}>
        <Eye aria-hidden="true" /><span>{busy === 'preview' ? 'Loading preview…' : preview ? 'Close preview' : 'Preview'}</span>
      </Button>
      <Button className="project-artifact-button" variant="outline" size="sm" type="button"
        data-artifact-action="download" aria-busy={busy === 'download'} disabled={!client || !projectId || busy !== null} onClick={() => void downloadArtifact()}>
        <Download aria-hidden="true" /><span>{busy === 'download' ? 'Preparing…' : 'Download'}</span>
      </Button>
      {!disabled && <Button className="project-artifact-button" variant="ghost" size="sm" type="button"
        ref={removeButtonRef} data-artifact-action="remove"
        disabled={!client || !projectId || busy !== null} onClick={() => { setConfirmDelete(value => !value); setError(''); }}>
        <Trash2 aria-hidden="true" /><span>{confirmDelete ? 'Keep artifact' : 'Remove'}</span>
      </Button>}
    </> : <Button className="project-artifact-button" variant="outline" size="sm" type="button" data-artifact-action="save"
      aria-busy={busy === 'save'} disabled={!client || !projectId || disabled || busy !== null} onClick={() => void saveArtifact()}>
      <FileText aria-hidden="true" /><span>{busy === 'save' ? 'Saving artifact…' : 'Save as artifact'}</span>
    </Button>}
    {status && <span className="project-artifact-status" role="status" aria-live="polite">{status}</span>}
    {error && <span className="project-artifact-error" role="alert">{error}</span>}
    {confirmDelete && savedArtifact && <div className="project-artifact-confirm" role="group" aria-label="Confirm artifact removal">
      <p>Remove <strong>{savedArtifact.name}</strong> from this project? This cannot be undone.</p>
      <Button variant="destructive" size="sm" type="button" data-artifact-action="confirm-delete"
        disabled={busy !== null} onClick={() => void deleteArtifact()}>
        {busy === 'delete' ? 'Removing…' : 'Confirm removal'}
      </Button>
      <Button variant="secondary" size="sm" type="button" data-artifact-action="cancel-delete" disabled={busy !== null}
        onClick={() => { setConfirmDelete(false); requestAnimationFrame(() => removeButtonRef.current?.focus()); }}>Keep artifact</Button>
    </div>}
    {preview && savedArtifact && <section id={`artifact-preview-${savedArtifact.id}`} className="project-artifact-preview"
      role="region" aria-label={`Preview ${savedArtifact.name}`} aria-busy={busy === 'preview'}>
      <header><div><p className="project-artifact-eyebrow">PROJECT ARTIFACT · MARKDOWN</p><h3>{preview.name}</h3></div>
        <p>{preview.byteLength.toLocaleString()} bytes · SHA-256 {preview.sha256.slice(0, 12)}…</p></header>
      <div className="project-artifact-rendered"><Suspense fallback={<p role="status">Loading safe Markdown preview…</p>}>
        <MarkdownRenderer content={preview.content} idPrefix={`artifact-${preview.id}`} />
      </Suspense></div>
    </section>}
  </div>;
}
