import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ApiError, type createApi, type KnowledgeSource } from '../api';
import { Button } from './button';

export type WorkspaceSourceReference = { projectId: string; sourceId: string; sha256: string; startLine: number; endLine: number };

export function isMatchingWorkspaceSource(source: KnowledgeSource, reference: WorkspaceSourceReference) {
  return source.sourceId === reference.sourceId && source.sha256 === reference.sha256 &&
    source.startLine === reference.startLine && source.endLine === reference.endLine;
}

export function workspaceSourceError(error: unknown) {
  if (error instanceof ApiError && error.status === 410) return 'This file changed. Refresh the project index and search again.';
  if (error instanceof ApiError && error.status === 404) return 'This file is no longer available in this project. Search again.';
  return 'The file preview could not be loaded. Try again.';
}

export function WorkspaceSourceDialog({ client, reference, onClose }: {
  client: ReturnType<typeof createApi>; reference: WorkspaceSourceReference; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [source, setSource] = useState<KnowledgeSource | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    closeButton.current?.focus();
    return () => { element?.close(); };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setSource(null); setError('');
    void client.openKnowledgeSource(reference.projectId, reference.sourceId, reference.sha256,
      reference.startLine, reference.endLine, controller.signal).then(({ source: result }) => {
        if (controller.signal.aborted) return;
        if (!isMatchingWorkspaceSource(result, reference)) { setError('The file version no longer matches. Search again.'); return; }
        setSource(result);
      }).catch((problem: unknown) => { if (!controller.signal.aborted) setError(workspaceSourceError(problem)); });
    return () => controller.abort();
  }, [client, reference, attempt]);

  function close() {
    // Release the native modal before restoring focus to the palette's opener.
    dialog.current?.close();
    onClose();
  }

  return createPortal(<dialog ref={dialog} className="workspace-source-dialog" aria-labelledby="workspace-source-title"
    onCancel={event => { event.preventDefault(); close(); }}>
    <div className="workspace-source-heading"><h2 id="workspace-source-title">{source ? `File preview · ${source.path}` : 'File preview'}</h2>
      <Button ref={closeButton} variant="ghost" onClick={close}>Close preview</Button></div>
    {!source && !error && <p role="status">Loading verified file context…</p>}
    {error && <div><p role="alert">{error}</p><Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Retry preview</Button></div>}
    {source && <><p role="status">Lines {source.startLine}–{source.endLine} of {source.lineCount} · verified indexed version</p>
      <pre tabIndex={0} aria-label={`File lines ${source.startLine} to ${source.endLine}`}>
        {source.content.split('\n').map((line, index) => <span className="knowledge-source-line" key={source.startLine + index}>
          <span className="knowledge-source-line-number" aria-hidden="true">{source.startLine + index}</span>{line || ' '}</span>)}
      </pre></>}
  </dialog>, document.body);
}
