import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, countProjectInstructionCodePoints, isProjectInstructionWithinLimit, MAX_PROJECT_INSTRUCTIONS_CHARACTERS, truncateProjectInstructionCodePoints, type ProjectInstructions } from '../api';
import { Button } from './button';
import { mergeArtifactDraft as mergeIndependentEdits } from './artifact-merge';

export type ProjectInstructionsEditorProps = {
  projectId: string;
  value: ProjectInstructions | null;
  loading?: boolean;
  loadError?: string | null;
  onDirtyChange: (projectId: string, dirty: boolean) => void;
  onSave: (projectId: string, input: { instructions: string; revision: number }) => Promise<ProjectInstructions>;
  onReload: (projectId: string) => Promise<ProjectInstructions>;
};

export const PROJECT_INSTRUCTIONS_REVISION_EXHAUSTED_MESSAGE = 'These instructions can no longer be saved because this project reached its revision limit.';

export function projectInstructionsSaveErrorMessage(problem: unknown): string {
  if (problem instanceof ApiError && problem.status === 409 && problem.code === 'PROJECT_INSTRUCTIONS_REVISION_EXHAUSTED') {
    return PROJECT_INSTRUCTIONS_REVISION_EXHAUSTED_MESSAGE;
  }
  return 'Could not save project instructions. Check the connection and try again.';
}

/** Keep the user's text while updating the revision used for the next explicit save. */
export function rebaseProjectInstructions(draft: string, latest: ProjectInstructions) {
  return { draft, base: latest, changed: draft !== latest.instructions };
}

export function ProjectInstructionsEditor({ projectId, value, loading = false, loadError = null, onDirtyChange, onSave, onReload }: ProjectInstructionsEditorProps) {
  const [draft, setDraft] = useState(value?.instructions ?? '');
  const [base, setBase] = useState<ProjectInstructions | null>(value);
  const [saving, setSaving] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  const [reviewedLatest, setReviewedLatest] = useState<ProjectInstructions | null>(null);
  const [recoveryNotice, setRecoveryNotice] = useState('');
  const draftInput = useRef<HTMLTextAreaElement>(null);
  const focusDraftAfterRecovery = useRef(false);

  useEffect(() => {
    if (!reloading && focusDraftAfterRecovery.current) {
      focusDraftAfterRecovery.current = false;
      draftInput.current?.focus();
    }
  }, [reloading, recoveryNotice]);

  useEffect(() => {
    if (!value) return;
    if (!base) {
      setBase(value);
      setDraft(value.instructions);
      return;
    }
    if (value.revision <= base.revision) return;
    if (draft === base.instructions || draft === value.instructions) {
      setBase(value);
      if (draft !== value.instructions) setDraft(value.instructions);
      setConflict(false);
      setSaveError('');
      setReviewedLatest(null);
      setRecoveryNotice('');
    } else {
      setConflict(true);
      setReviewedLatest(null);
      setRecoveryNotice('');
    }
  }, [base, draft, value]);

  const changed = base !== null && draft !== base.instructions;
  const unavailable = loading || Boolean(loadError) || base === null;

  useEffect(() => { onDirtyChange(projectId, changed); }, [changed, onDirtyChange, projectId]);
  useEffect(() => () => onDirtyChange(projectId, false), [onDirtyChange, projectId]);
  const draftCodePoints = countProjectInstructionCodePoints(draft);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!base || !changed || saving || conflict || !isProjectInstructionWithinLimit(draft)) return;
    setSaving(true);
    setSaveError('');
    setSaved(false);
    try {
      const updated = await onSave(projectId, { instructions: draft, revision: base.revision });
      setBase(updated);
      setDraft(updated.instructions);
      onDirtyChange(projectId, false);
      setConflict(false);
      setReviewedLatest(null);
      setRecoveryNotice('');
      setSaved(true);
    } catch (problem) {
      if (problem instanceof ApiError && problem.status === 409 && problem.code === 'REVISION_CONFLICT') {
        setConflict(true);
        setSaved(false);
      } else {
        setSaveError(projectInstructionsSaveErrorMessage(problem));
      }
    } finally {
      setSaving(false);
    }
  }

  async function reloadLatest(keepDraft = false, merge = false) {
    setReloading(true);
    setSaveError('');
    setSaved(false);
    setRecoveryNotice('');
    try {
      const latest = await onReload(projectId);
      if (merge && base) {
        const combined = mergeIndependentEdits(base.instructions, draft, latest.instructions);
        if (combined === null || !isProjectInstructionWithinLimit(combined)) {
          setSaveError(combined === null ? 'These changes overlap. Your draft is preserved; review the latest revision and resolve them manually.'
            : 'The merged instructions exceed the character limit. Your draft is preserved for manual review.');
          setReviewedLatest(latest);
          return;
        }
        setBase(latest); setDraft(combined);
        onDirtyChange(projectId, combined !== latest.instructions);
        setReviewedLatest(latest); setConflict(false);
        setRecoveryNotice('Separate changes merged. Review the instructions before saving.');
        focusDraftAfterRecovery.current = true;
        return;
      }
      const recovered = rebaseProjectInstructions(keepDraft ? draft : latest.instructions, latest);
      setBase(recovered.base);
      setDraft(recovered.draft);
      setReviewedLatest(keepDraft ? latest : null);
      setRecoveryNotice(keepDraft ? 'Latest revision loaded. Your draft is preserved for review.' : 'Latest revision loaded. The previous draft was discarded.');
      onDirtyChange(projectId, recovered.changed);
      setConflict(false);
      focusDraftAfterRecovery.current = true;
    } catch {
      setSaveError('Could not reload the latest project instructions. Try again.');
    } finally {
      setReloading(false);
    }
  }

  return <section className="project-instructions" aria-labelledby="project-instructions-title" data-project-id={projectId}>
    <div className="project-instructions-heading">
      <div>
        <p className="projects-eyebrow">PROJECT CONTEXT</p>
        <h3 id="project-instructions-title">Instructions</h3>
        <p>Give ECHA project-specific guidance that applies to work in this workspace.</p>
      </div>
      {base && <span className="project-instructions-revision">Revision {base.revision}</span>}
    </div>
    {loading && <p className="project-instructions-status" role="status">Loading project instructions…</p>}
    {loadError && <div className="projects-error" role="alert"><span>{loadError}</span><Button variant="outline" size="sm" type="button" onClick={() => void reloadLatest(changed)} disabled={reloading}>{reloading ? 'Retrying…' : 'Try again'}</Button></div>}
    <form className="project-instructions-form" onSubmit={event => void submit(event)}>
      <label htmlFor="project-instructions-draft">Instructions for this project</label>
      <textarea ref={draftInput} id="project-instructions-draft" value={draft} maxLength={MAX_PROJECT_INSTRUCTIONS_CHARACTERS * 2}
        onChange={event => { const next = truncateProjectInstructionCodePoints(event.target.value); setDraft(next); onDirtyChange(projectId, base !== null && next !== base.instructions); setSaved(false); setSaveError(''); }}
        aria-describedby="project-instructions-help project-instructions-count" disabled={unavailable || saving || reloading}
        placeholder="For example: Use the approved terminology, keep recommendations concise, and cite project sources." />
      <div className="project-instructions-meta">
        <span id="project-instructions-help">Used in this project’s persistent conversations and ECHA tasks. Cloud-assisted Codex tasks include these instructions and send their text to your configured Codex account.</span>
        <span id="project-instructions-count" aria-live="polite" aria-atomic="true">{draftCodePoints.toLocaleString()} / {MAX_PROJECT_INSTRUCTIONS_CHARACTERS.toLocaleString()} characters</span>
      </div>
      <div className="project-instructions-actions">
        {conflict && <div className="project-instructions-conflict" role="alert">
          <span>These instructions changed in another session. Your draft is preserved. Keep it to review against the latest revision, or reload and discard it.</span>
          <div className="project-instructions-recovery-actions">
            <Button variant="outline" size="sm" type="button" aria-label="Reload latest and discard draft" onClick={() => void reloadLatest()} disabled={reloading || saving}>
              {reloading ? 'Reloading…' : 'Reload latest'}
            </Button>
            <Button variant="outline" size="sm" type="button" onClick={() => void reloadLatest(true)} disabled={reloading || saving}>Keep draft and load latest</Button>
            <Button variant="outline" size="sm" type="button" onClick={() => void reloadLatest(true, true)} disabled={reloading || saving}>Merge separate changes</Button>
          </div>
        </div>}
        {recoveryNotice && <p className="project-instructions-status" role="status">{recoveryNotice}</p>}
        {reviewedLatest && <details className="project-instructions-latest"><summary>Review loaded revision {reviewedLatest.revision}</summary>
          <pre>{reviewedLatest.instructions || '(No instructions)'}</pre></details>}
        {saveError && <p className="project-instructions-error" role="alert">{saveError}</p>}
        {saved && <p className="project-instructions-saved" role="status">Instructions saved for this project.</p>}
        <Button type="submit" disabled={unavailable || saving || reloading || conflict || !changed || !isProjectInstructionWithinLimit(draft)}>
          {saving ? 'Saving…' : 'Save instructions'}
        </Button>
      </div>
    </form>
  </section>;
}
