import { useId, useState } from 'react';
import type { IndependentWorkspaceReview, WorkspaceEvidence } from '../api';

type EvidenceKind = 'build' | 'test' | 'lint';
type RequiredEvidenceKind = 'build' | 'test';
export type EvidenceSelection = Record<RequiredEvidenceKind, string> & { lint?: string };

/** Match the snapshots reviewed by the independent verifier before allowing submission. */
export function currentVerificationEvidence(entries: readonly WorkspaceEvidence[], taskId: string, review: IndependentWorkspaceReview | undefined, kind: EvidenceKind): WorkspaceEvidence[] {
  if (!review) return [];
  return entries.filter(entry => entry.taskId === taskId && entry.kind === kind && entry.success && entry.complete && entry.current &&
    review.evidence.some(item => item.id === entry.id && item.kind === kind && item.success && item.complete && item.current) &&
    (kind === 'test' ? (entry.snapshotFingerprint ?? entry.sourceFingerprint) === review.testSnapshotFingerprint :
      entry.sourceFingerprint === review.sourceFingerprint));
}

export function selectedVerificationEvidence(selection: EvidenceSelection, builds: readonly WorkspaceEvidence[], tests: readonly WorkspaceEvidence[], lints: readonly WorkspaceEvidence[] = []): string[] | null {
  const build = builds.find(item => item.id === selection.build), test = tests.find(item => item.id === selection.test);
  const lint = selection.lint ? lints.find(item => item.id === selection.lint) : undefined;
  if (!build || !test || build.id === test.id || (selection.lint && (!lint || lint.id === build.id || lint.id === test.id))) return null;
  return [build.id, test.id, ...(lint ? [lint.id] : [])];
}

export function WorkspaceEvidenceSelection({ entries, taskId, review, disabled, onVerify }: {
  entries: readonly WorkspaceEvidence[]; taskId: string; review: IndependentWorkspaceReview | undefined;
  disabled: boolean; onVerify: (ids: string[]) => void | Promise<void>;
}) {
  const id = useId();
  const [selection, setSelection] = useState<EvidenceSelection>({ build: '', test: '', lint: '' });
  const builds = currentVerificationEvidence(entries, taskId, review, 'build');
  const tests = currentVerificationEvidence(entries, taskId, review, 'test');
  const lints = currentVerificationEvidence(entries, taskId, review, 'lint');
  const selected = selectedVerificationEvidence(selection, builds, tests, lints);
  function field(kind: EvidenceKind, options: WorkspaceEvidence[], label: string) {
    const value = options.some(item => item.id === selection[kind]) ? selection[kind] : '';
    return <div><label htmlFor={`${id}-${kind}`}>{label}</label>{' '}
      <select id={`${id}-${kind}`} value={value} disabled={disabled || !options.length}
        onChange={event => setSelection(previous => ({ ...previous, [kind]: event.target.value }))}>
        <option value="">{kind === 'lint' ? 'No lint evidence selected' : `Choose ${kind} evidence`}</option>
        {options.map(item => <option key={item.id} value={item.id}>
          {new Date(item.createdAt).toLocaleString()} · {item.id.slice(0, 8)} · {item.files} files
        </option>)}
      </select></div>;
  }
  return <fieldset disabled={disabled} aria-label="Verification evidence selection">
    <legend>Select verification evidence</legend>
    <p>Choose a passing, complete build and isolated test run that match the reviewed inputs. You may also attach a passing lint result.</p>
    {field('build', builds, 'Build evidence')}{field('test', tests, 'Isolated test evidence')}
    {field('lint', lints, 'Lint evidence (optional)')}
    {review && (!builds.length || !tests.length) && <p role="status">No matching {!builds.length && !tests.length ? 'build or test' : !builds.length ? 'build' : 'test'} evidence. Run the missing checks and review the saved evidence again.</p>}
    <button type="button" disabled={disabled || !selected} onClick={() => { if (selected && !disabled) void onVerify(selected); }}>Verify with build and tests</button>
  </fieldset>;
}
