import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { createApi, IndependentWorkspaceReview, WorkspaceReviewAcknowledgment } from '../api';

type Finding = IndependentWorkspaceReview['findings'][number];
export const workspaceFindingKey = (finding: Pick<Finding, 'path' | 'line' | 'rule'>) => JSON.stringify([finding.path, finding.line, finding.rule]);

export function workspaceReviewAcknowledgment(review: IndependentWorkspaceReview | null, reasons: Record<string, string>): WorkspaceReviewAcknowledgment | null {
  if (!review || review.truncated || review.filesReviewed !== review.filesAvailable || review.findings.some(f => f.severity === 'high')) return null;
  const acknowledgments = review.findings.map(finding => ({ path: finding.path, line: finding.line, rule: finding.rule,
    rationale: (reasons[workspaceFindingKey(finding)] ?? '').trim() }));
  if (acknowledgments.some(item => item.rationale.length < 20 || item.rationale.length > 1000 || /[\u0000-\u001f\u007f-\u009f]/u.test(item.rationale))) return null;
  return { reviewFingerprint: review.reviewFingerprint, acknowledgments };
}

/** Mount with a project/task key so review results and drafts never cross task scopes. */
export function WorkspaceReviewCheck({ client, projectId, taskId, children }: {
  client: ReturnType<typeof createApi>; projectId: string; taskId: string;
  children: (acknowledgment: WorkspaceReviewAcknowledgment | null) => ReactNode;
}) {
  const [review, setReview] = useState<IndependentWorkspaceReview | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, [projectId, taskId]);
  useEffect(() => { setReview(null); setReasons({}); setBusy(false); setError(''); }, [projectId, taskId]);
  async function check() {
    pending.current?.abort();
    const controller = new AbortController(); pending.current = controller;
    setBusy(true); setReview(null); setReasons({}); setError('');
    try {
      const result = await client.reviewWorkspace(projectId, taskId, controller.signal);
      if (!controller.signal.aborted) setReview(result);
    } catch { if (!controller.signal.aborted) setError('Could not review the saved workspace. Check access and try again.'); }
    finally { if (pending.current === controller) { pending.current = null; setBusy(false); } }
  }
  const acknowledgment = workspaceReviewAcknowledgment(review, reasons);
  return <section aria-label="Workspace source review">
    <p>Review the current saved sources before verifying. High-severity findings and incomplete coverage must be fixed before completion.</p>
    <button type="button" disabled={busy} onClick={() => void check()}>{busy ? 'Reviewing sources…' : 'Review saved sources'}</button>
    {error && <p role="alert">{error}</p>}
    {review && <div>
      <p role="status">{review.filesReviewed} of {review.filesAvailable} files reviewed · {review.findings.length} findings
        {review.truncated && ' · Incomplete coverage'}</p>
      <p>{review.limitation}</p>
      {review.findings.length > 0 && <ul aria-label="Source review findings">{review.findings.map(finding => {
        const key = workspaceFindingKey(finding);
        return <li key={key}><p>{finding.path}:{finding.line} · {finding.rule.replaceAll('-', ' ')} · {finding.severity}</p>
          {finding.severity === 'review' && <label>Review rationale for {finding.path}:{finding.line} ({finding.rule})
            <textarea value={reasons[key] ?? ''} minLength={20} maxLength={1000} rows={2}
              onChange={event => setReasons(previous => ({ ...previous, [key]: event.target.value }))} /></label>}</li>;
      })}</ul>}
    </div>}
    {children(acknowledgment)}
  </section>;
}
