import { useEffect, useRef, useState } from 'react';
import { ApiError, type createApi, type WorkspaceVerificationReceipt, type WorkspaceVerificationFreshness } from '../api';
import { Button } from './button';

/** Validate untrusted responses before presenting them as verification evidence. */
export function isWorkspaceVerificationReceipt(value: unknown, taskId: string, revision: number): value is WorkspaceVerificationReceipt {
  if (!value || typeof value !== 'object') return false;
  const receipt = value as Partial<WorkspaceVerificationReceipt>;
  const attestation = receipt.attestation;
  const hash = /^[a-f0-9]{64}$/u;
  const id = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
  return receipt.schemaVersion === 1 && receipt.taskId === taskId && receipt.completedRevision === revision &&
    Number.isSafeInteger(revision) && revision > 0 && !!attestation && attestation.version === 1 &&
    [attestation.sourceSha256, attestation.testSnapshotSha256, attestation.reviewSha256, attestation.claimsSha256]
      .every(item => typeof item === 'string' && hash.test(item)) && Array.isArray(attestation.evidenceIds) &&
    [0, 2].includes(attestation.evidenceIds.length) && new Set(attestation.evidenceIds).size === attestation.evidenceIds.length &&
    attestation.evidenceIds.every(item => typeof item === 'string' && id.test(item));
}

/** Mount with a project, task and revision key so results never cross scopes. */
export function WorkspaceVerificationReceiptPanel({ client, projectId, taskId, revision }: {
  client: ReturnType<typeof createApi>; projectId: string; taskId: string; revision: number;
}) {
  const [receipt, setReceipt] = useState<WorkspaceVerificationReceipt | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'missing' | 'error' | 'loaded'>('idle');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, []);
  async function load() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setStatus('loading');
    try {
      const result = await client.workspaceVerificationReceipt(projectId, taskId, controller.signal);
      if (controller.signal.aborted) return;
      if (!isWorkspaceVerificationReceipt(result, taskId, revision)) throw new Error('INVALID_RECEIPT');
      setReceipt(result);
      setStatus('loaded');
    } catch (problem) {
      if (!controller.signal.aborted) setStatus(problem instanceof ApiError && problem.status === 404 ? 'missing' : 'error');
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }
  return <section className="tasks-evidence" aria-label="Workspace verification receipt" aria-busy={status === 'loading'}>
    <h3>Workspace verification receipt</h3>
    <p>If this task completed through independent workspace review, inspect its recorded fingerprints. The receipt describes the historical review and does not confirm the workspace is unchanged today.</p>
    {(status === 'idle' || status === 'error') && <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
      {status === 'error' ? 'Try loading again' : 'Load receipt'}
    </Button>}
    {status === 'loading' && <p role="status">Loading workspace verification receipt…</p>}
    {status === 'missing' && <p role="status">No workspace verification receipt is available for this task revision.</p>}
    {status === 'error' && <p role="alert">The workspace verification receipt could not be loaded or validated.</p>}
    {status === 'loaded' && receipt && <div>
      <p>Completed revision {receipt.completedRevision}</p>
      <dl className="workspace-receipt-hashes">
        <dt>Source SHA-256</dt><dd>{receipt.attestation.sourceSha256}</dd>
        <dt>Test snapshot SHA-256</dt><dd>{receipt.attestation.testSnapshotSha256}</dd>
        <dt>Review SHA-256</dt><dd>{receipt.attestation.reviewSha256}</dd>
        <dt>Claims SHA-256</dt><dd>{receipt.attestation.claimsSha256}</dd>
        <dt>Build and test evidence IDs</dt><dd>{receipt.attestation.evidenceIds.length ? receipt.attestation.evidenceIds.join(', ') : 'No build or test evidence attached'}</dd>
      </dl>
      <WorkspaceVerificationFreshnessPanel client={client} projectId={projectId} taskId={taskId} revision={revision} />
    </div>}
  </section>;
}

export function isWorkspaceVerificationFreshness(value: unknown, taskId: string, revision: number): value is WorkspaceVerificationFreshness {
  if (!value || typeof value !== 'object') return false;
  const result = value as Partial<WorkspaceVerificationFreshness>;
  const states = ['matches', 'changed', 'incomplete'];
  return result.schemaVersion === 1 && result.taskId === taskId && result.completedRevision === revision &&
    typeof result.observedAt === 'string' && Number.isFinite(Date.parse(result.observedAt)) &&
    states.includes(result.source ?? '') && states.includes(result.tests ?? '');
}

function WorkspaceVerificationFreshnessPanel({ client, projectId, taskId, revision }: {
  client: ReturnType<typeof createApi>; projectId: string; taskId: string; revision: number;
}) {
  const [result, setResult] = useState<WorkspaceVerificationFreshness | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'error' | 'loaded'>('idle');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, []);
  async function inspect() {
    if (pending.current) return;
    const controller = new AbortController(); pending.current = controller;
    setResult(null); setState('loading');
    try {
      const fresh = await client.workspaceVerificationFreshness(projectId, taskId, controller.signal);
      if (controller.signal.aborted) return;
      if (!isWorkspaceVerificationFreshness(fresh, taskId, revision)) throw new Error('INVALID_OBSERVATION');
      setResult(fresh); setState('loaded');
    } catch { if (!controller.signal.aborted) setState('error'); }
    finally { if (pending.current === controller) pending.current = null; }
  }
  const describe = (value: WorkspaceVerificationFreshness['source']) => value === 'matches' ? 'Matches the recorded input fingerprint'
    : value === 'changed' ? 'Differs from the recorded input fingerprint' : 'Input scan incomplete or unstable';
  return <section aria-label="Current workspace input comparison" aria-busy={state === 'loading'}>
    <h4>Current input comparison</h4>
    <p>Compares bounded source and test inputs without running tests. Files may change after the observation.</p>
    <Button type="button" variant="outline" size="sm" disabled={state === 'loading'} onClick={() => void inspect()}>Compare current inputs</Button>
    {state === 'loading' && <p role="status">Inspecting workspace inputs…</p>}
    {state === 'error' && <p role="alert">Current inputs could not be compared. Check the task workspace and try again.</p>}
    {result && <div role="status"><p>Observed <time dateTime={result.observedAt}>{result.observedAt}</time></p>
      <p>Source · {describe(result.source)}</p><p>Tests · {describe(result.tests)}</p></div>}
  </section>;
}
