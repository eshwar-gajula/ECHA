import React from 'react';
import type { createApi, WorkspaceProposalVerification } from '../api';
import { Button } from './button';

type Client = ReturnType<typeof createApi>;
type Binding = { id: string; originalSha256: string; updatedSha256: string };

/** A response is useful only for the exact proposal currently being reviewed. */
export function matchesPatchVerification(result: WorkspaceProposalVerification, proposal: Binding): boolean {
  return !!result && result.proposalId === proposal.id && result.originalSha256 === proposal.originalSha256 &&
    result.updatedSha256 === proposal.updatedSha256 && result.mode === 'bounded-typescript-overlay' &&
    typeof result.buildSucceeded === 'boolean' && /^[a-f0-9]{64}$/u.test(result.sourceFingerprint) &&
    [result.filesChecked, result.baselineErrors, result.resultingErrors, result.introducedErrors].every(n => Number.isSafeInteger(n) && n >= 0) &&
    Array.isArray(result.diagnostics) && result.diagnostics.length <= 200 && result.diagnostics.every(d => d &&
      (d.path === null || typeof d.path === 'string') && (d.line === null || Number.isSafeInteger(d.line) && d.line > 0) &&
      (d.column === null || Number.isSafeInteger(d.column) && d.column > 0) && Number.isSafeInteger(d.code) && d.code >= 0);
}

/** Mount with a key containing project, proposal and hashes so changing review
 * scope discards the previous result and cancels its pending request. */
export function PatchProposalVerification({ client, projectId, proposal }: { client: Client | null; projectId: string; proposal: Binding }) {
  const [result, setResult] = React.useState<WorkspaceProposalVerification | null>(null);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const request = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => { request.current?.abort(); request.current = null; }, []);
  async function verify() {
    if (!client) return;
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    setBusy(true); setError(''); setResult(null);
    try {
      const response = await client.verifyPatchProposal(projectId, proposal.id, controller.signal);
      if (controller.signal.aborted || request.current !== controller) return;
      if (!matchesPatchVerification(response, proposal)) throw new Error('Invalid verification response');
      setResult(response);
    } catch {
      if (!controller.signal.aborted && request.current === controller) setError('Verification could not be completed. The proposal may have changed or expired. Reopen it and try again.');
    } finally {
      if (!controller.signal.aborted && request.current === controller) { request.current = null; setBusy(false); }
    }
  }
  return <section aria-label="Proposal verification" className="patch-verification">
    <Button type="button" variant="outline" disabled={!client || busy} aria-busy={busy} onClick={() => void verify()}>
      {busy ? 'Verifying proposal…' : 'Verify proposed change'}</Button>
    {busy && <p role="status">Checking the proposed change in memory.</p>}
    {error && <p role="alert">{error}</p>}
    {result && <div role="status" aria-live="polite">
      <p>{result.buildSucceeded ? 'Bounded TypeScript build succeeded.' : 'Bounded TypeScript build did not succeed.'} {result.introducedErrors} new errors, {result.resultingErrors} total errors ({result.baselineErrors} before). Checked {result.filesChecked} files.</p>
      {result.diagnostics.length > 0 && <ul aria-label="New compiler errors">{result.diagnostics.map((d, index) => <li key={index}>
        TS{d.code}{d.path ? ` · ${d.path}${d.line ? `:${d.line}${d.column ? `:${d.column}` : ''}` : ''}` : ''}</li>)}</ul>}
      <p className="help-text">This checks an in-memory source overlay. It does not run tests, approve or apply the change. Source fingerprint {result.sourceFingerprint}.</p>
    </div>}
  </section>;
}
