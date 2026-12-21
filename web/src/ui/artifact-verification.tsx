import { useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { ApiError, type ArtifactVerification as Verification, type createApi } from '../api';
import { Button } from './button';
import { checkArtifactReceipt } from './artifact-receipt-check';

export function ArtifactVerification({ client, projectId, artifactId, version }: {
  client: ReturnType<typeof createApi>; projectId: string; artifactId: string; version: number;
}) {
  const [receipt, setReceipt] = useState<Verification | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [localCheck, setLocalCheck] = useState('');
  const pending = useRef<AbortController | null>(null);
  function accept(result: Verification) {
    if (result.projectId !== projectId || result.artifactId !== artifactId || result.version !== version ||
        result.method !== 'sha256-metadata-v1' || !['passed', 'failed'].includes(result.outcome)) throw new Error('INVALID_VERIFICATION');
    setReceipt(result); setLocalCheck('');
  }
  useEffect(() => {
    const controller = new AbortController();
    pending.current = controller;
    void client.getArtifactVerification(projectId, artifactId, version, controller.signal).then(({ verification }) => {
      if (!controller.signal.aborted) accept(verification);
    }).catch(problem => {
      if (!controller.signal.aborted && !(problem instanceof ApiError && problem.status === 404)) setError('Could not load verification evidence.');
    }).finally(() => { if (pending.current === controller) pending.current = null; });
    return () => controller.abort();
    // The component is keyed by project, artifact and revision.
  }, [client, projectId, artifactId, version]);
  async function verify() {
    if (pending.current) return;
    const controller = new AbortController(); pending.current = controller;
    setBusy(true); setError('');
    try {
      const { verification } = await client.verifyProjectArtifactVersion(projectId, artifactId, version, controller.signal);
      if (!controller.signal.aborted) accept(verification);
    } catch { if (!controller.signal.aborted) setError('Could not verify this revision. Try again.'); }
    finally { if (pending.current === controller) pending.current = null; if (!controller.signal.aborted) setBusy(false); }
  }
  async function checkLocally() {
    if (!receipt || pending.current) return;
    const controller = new AbortController(); pending.current = controller;
    setBusy(true); setError(''); setLocalCheck('');
    try {
      const { artifact } = await client.getProjectArtifactVersion(projectId, artifactId, version, controller.signal);
      const matches = await checkArtifactReceipt(receipt, artifact);
      if (!controller.signal.aborted) setLocalCheck(matches
        ? 'Browser SHA-256 check passed for the saved revision.'
        : 'Browser check failed. The saved revision does not match the verification receipt.');
    } catch { if (!controller.signal.aborted) setError('Could not check the saved revision in this browser.'); }
    finally { if (pending.current === controller) pending.current = null; if (!controller.signal.aborted) setBusy(false); }
  }
  function downloadReceipt() {
    if (!receipt) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url; link.download = `echa-verification-v${version}.json`; link.hidden = true;
    document.body.appendChild(link);
    try { link.click(); } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30_000); }
  }
  return <section className="artifacts-verification" aria-label={`Verification for revision ${version}`}>
    <Button variant="outline" size="sm" disabled={busy} onClick={() => void verify()} aria-busy={busy}>
      <ShieldCheck aria-hidden="true" />{busy ? 'Verifying…' : `Verify revision ${version}`}
    </Button>
    <p className="help-text">Checks saved bytes, UTF-8, revision linkage and current-head consistency. Unsaved edits are excluded.</p>
    {receipt && <div role="status"><strong>Revision {version} · {receipt.outcome === 'passed' ? 'Passed' : 'Failed'}</strong>
      <p>Checked {new Date(receipt.checkedAt).toLocaleString()} · {receipt.method}</p>
      <ul>{Object.entries(receipt.checks).map(([name, passed]) => <li key={name}>{name}: {passed ? 'Passed' : 'Failed'}</li>)}</ul>
      <p className="artifacts-verification-hash">Expected SHA-256: {receipt.expectedSha256}<br />Actual SHA-256: {receipt.actualSha256 ?? 'Unavailable'}</p>
      <small>Evidence ID: {receipt.id}</small>
      <div className="knowledge-actions">
        <Button variant="outline" size="sm" disabled={busy || receipt.outcome !== 'passed'} onClick={() => void checkLocally()}>Check in browser</Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={downloadReceipt}>Download receipt JSON</Button>
      </div>
      {localCheck && <p role="status">{localCheck}</p>}
    </div>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
