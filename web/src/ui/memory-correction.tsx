import { useEffect, useRef, useState } from 'react';
import { ApiError, type createApi, type MemoryItem } from '../api';
import { recoverMemoryCorrection } from './memory-correction-recovery';

export function MemoryCorrection({ client, item, onCorrected }: {
  client: ReturnType<typeof createApi> | null; item: MemoryItem; onCorrected: (item: MemoryItem) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [base, setBase] = useState(item);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [reviewLatest, setReviewLatest] = useState<MemoryItem | null>(null);
  const controller = useRef<AbortController | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => { if (editing) field.current?.focus(); }, [editing]);

  function cancel() {
    setEditing(false); setConflict(false); setError(''); setStatus('');
    window.setTimeout(() => editButton.current?.focus(), 0);
  }
  async function submit() {
    if (!client || controller.current || !draft.trim()) return;
    const request = new AbortController(); controller.current = request;
    setBusy(true); setError(''); setStatus('');
    try {
      const updated = await client.correctMemory(base.projectId, base.id, base.revision, draft.trim(), request.signal);
      if (request.signal.aborted) return;
      if (updated.projectId !== base.projectId || updated.id !== base.id) throw new Error('MEMORY_SCOPE_INVALID');
      onCorrected(updated); setEditing(false); setStatus('Memory corrected.');
      window.setTimeout(() => editButton.current?.focus(), 0);
    } catch (problem) {
      if (request.signal.aborted) return;
      if (problem instanceof ApiError && problem.code === 'MEMORY_REVISION_EXHAUSTED') {
        setError('This memory cannot be corrected because its revision limit was reached.');
      } else if (problem instanceof ApiError && problem.status === 409) {
        setConflict(true); setError('This memory changed elsewhere. Your draft is preserved. Choose how to load the latest version.');
      } else setError(problem instanceof ApiError && problem.status === 404 ? 'This memory is no longer available.' : 'Could not correct this memory. Try again.');
    } finally { if (controller.current === request) controller.current = null; if (!request.signal.aborted) setBusy(false); }
  }
  async function reload(keepDraft: boolean) {
    if (!client || controller.current) return;
    const request = new AbortController(); controller.current = request;
    setBusy(true);
    try {
      const latest = await client.getMemory(base.projectId, base.id, request.signal);
      if (request.signal.aborted) return;
      if (latest.projectId !== base.projectId || latest.id !== base.id) throw new Error('MEMORY_SCOPE_INVALID');
      const recovered = recoverMemoryCorrection(draft, latest, keepDraft);
      setBase(recovered.base); setDraft(recovered.draft); onCorrected(latest);
      setReviewLatest(recovered.reviewLatest);
      setConflict(false); setError(''); setStatus(keepDraft ? 'Latest version loaded. Your draft is preserved for review.' : 'Latest memory loaded. Previous draft discarded.');
    } catch (problem) {
      if (!request.signal.aborted) setError(problem instanceof ApiError && problem.status === 404
        ? 'This memory is no longer available.' : 'Could not reload this memory. Try again.');
    } finally {
      if (controller.current === request) controller.current = null;
      if (!request.signal.aborted) {
        setBusy(false);
        window.setTimeout(() => { if (document.activeElement === document.body) field.current?.focus(); }, 0);
      }
    }
  }
  const fieldId = `memory-correction-${item.id}`;
  return <div className="memory-correction">
    {!editing ? <button ref={editButton} type="button" className="memory-forget" disabled={!client} onClick={() => {
      setBase(item); setDraft(item.content); setError(''); setStatus(''); setConflict(false); setReviewLatest(null); setEditing(true);
    }} aria-label={`Correct memory: ${item.content.slice(0, 70)}`}>Correct</button> : <form className="memory-create" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <label htmlFor={fieldId}>Correct memory</label>
      <textarea ref={field} id={fieldId} rows={3} maxLength={4000} value={draft} onChange={event => { setDraft(event.target.value); setStatus(''); }} disabled={busy} />
      <small>Saving updates this memory for future retrieval. Existing conversations remain unchanged.</small>
      {reviewLatest && <details><summary>Review loaded version {reviewLatest.revision}</summary><p>{reviewLatest.content}</p></details>}
      <div className="memory-create-footer">
        <button type="button" disabled={busy} onClick={cancel}>Cancel</button>
        {conflict ? <><button type="button" disabled={busy} onClick={() => void reload(true)}>Keep draft and load latest</button>
          <button type="button" disabled={busy} onClick={() => void reload(false)}>Load latest and discard draft</button></> :
          <button type="submit" disabled={busy || !draft.trim() || draft.trim() === base.content}>Save correction</button>}
      </div>
    </form>}
    {error && <p role="alert" className="memory-error">{error}</p>}
    {status && <p role="status" className="memory-status">{status}</p>}
  </div>;
}
