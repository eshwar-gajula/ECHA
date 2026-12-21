import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { createApi, ResearchCitationAudit, ResearchCitationReference, ResearchQuoteContext, ResearchReportEntry } from '../api';

export function quoteContextWarning(context?: ResearchQuoteContext): string {
  if (context?.kind === 'partial-lines') return 'The quote covers part of a source line. Surrounding wording may change its meaning.';
  if (context?.kind === 'ambiguous') return 'The quote appears multiple times in the cited range. Inspect the intended occurrence.';
  return '';
}

/** The gateway checks literal correspondence. A matching source line cannot establish factual truth. */
export function citationAuditLabel(result: Pick<ResearchCitationAudit, 'status' | 'claimEvidence' | 'quoteContext'>): string {
  if (result.status === 'unsupported-quote') return 'The quote was not found in the cited lines. The claim remains unverified.';
  if (result.status === 'source-unavailable') return 'The cited source version is unavailable. Refresh the comparison.';
  if (result.status !== 'supported-quote') throw new Error('Invalid audit response');
  const warning = quoteContextWarning(result.quoteContext);
  if (result.claimEvidence === 'contradicted-statement') return 'The claim and cited source line have opposing explicit statements. Revise the claim or choose another source.';
  if (result.claimEvidence === 'verbatim-statement') return `The claim and quote match a complete cited source line. Factual accuracy still needs review.${warning ? ` ${warning}` : ''}`;
  if (result.claimEvidence === 'review-required') return `The quote appears in the cited lines. Review whether it supports the claim and whether the claim is accurate.${warning ? ` ${warning}` : ''}`;
  if (result.claimEvidence === 'unverified') return 'The quote appears in the cited lines. The claim remains unverified.';
  throw new Error('Invalid audit response');
}

/** Reject a response belonging to another claim or source version. */
export function isCurrentCitationAudit(result: ResearchCitationAudit | undefined, claim: string, citation: ResearchCitationReference): boolean {
  return !!result && result.claim === claim.trim() && result.citation?.sourceId === citation.sourceId &&
    result.citation.sha256 === citation.sha256 && result.citation.startLine === citation.startLine && result.citation.endLine === citation.endLine;
}

export function ResearchCitationAuditForm({ client, projectId, citation, initialQuote, onClose, onAdd }: {
  client: ReturnType<typeof createApi>; projectId: string; citation: ResearchCitationReference; initialQuote: string; onClose: () => void;
  onAdd?: (entry: ResearchReportEntry) => boolean;
}) {
  const [claim, setClaim] = useState(initialQuote);
  const [quote, setQuote] = useState(initialQuote);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [addStatus, setAddStatus] = useState('');
  const pending = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const addFeedback = useRef<HTMLParagraphElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => () => { pending.current?.abort(); }, []);
  function invalidateCheck() {
    // A result belongs to the submitted text. Editing while a request is in
    // flight must never attach that result to the newly displayed text.
    pending.current?.abort();
    pending.current = null;
    setBusy(false); setStatus(''); setChecked(false); setAddStatus('');
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !claim.trim() || quote.trim().length < 8) return;
    pending.current?.abort();
    const controller = new AbortController(); pending.current = controller;
    setBusy(true); setStatus(''); setChecked(false);
    try {
      const { sourceId, sha256, startLine, endLine } = citation;
      const { results } = await client.auditResearchCitations(projectId, [{ claim: claim.trim(), quote: quote.trim(),
        citation: { sourceId, sha256, startLine, endLine } }], controller.signal);
      if (controller.signal.aborted) return;
      const result = results[0];
      if (!result || !isCurrentCitationAudit(result, claim, citation)) throw new Error('Invalid audit response');
      setStatus(citationAuditLabel(result));
      setChecked(result.status === 'supported-quote' && result.claimEvidence !== 'contradicted-statement');
    } catch { if (!controller.signal.aborted) setStatus('Could not check the quote. Try again.'); }
    finally { if (pending.current === controller) { pending.current = null; setBusy(false); } }
  }
  return <form aria-label="Check citation quote" onSubmit={event => void submit(event)}>
    <h5 ref={heading} tabIndex={-1}>Check citation quote</h5>
    <p>Lines {citation.startLine}–{citation.endLine} · SHA-256 {citation.sha256}</p>
    <label>Claim<textarea value={claim} maxLength={2000} onChange={event => { invalidateCheck(); setClaim(event.target.value); }} /></label>
    <label>Quoted passage<textarea value={quote} maxLength={4000} minLength={8} onChange={event => { invalidateCheck(); setQuote(event.target.value); }} /></label>
    <button type="submit" disabled={busy || !claim.trim() || quote.trim().length < 8}>{busy ? 'Checking…' : 'Check quote'}</button>
    {onAdd && checked && <button type="button" onClick={() => {
      const { sourceId, sha256, startLine, endLine } = citation;
      const added = onAdd({ claim: claim.trim(), quote: quote.trim(), citation: { sourceId, sha256, startLine, endLine } });
      setAddStatus(added ? 'Claim added to the report.' : 'This claim is already included or the report has reached 20 claims.');
      if (added) setChecked(false);
      window.requestAnimationFrame(() => addFeedback.current?.focus());
    }}>Add checked claim to report</button>}
    <button type="button" onClick={onClose}>Close citation check</button>
    {status && <p role="status">{status}</p>}
    {addStatus && <p ref={addFeedback} role="status" tabIndex={-1}>{addStatus}</p>}
  </form>;
}
