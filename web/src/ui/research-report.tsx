import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ApiError, type createApi, type RemoteResearchSource, type ResearchReport, type ResearchReportEntry,
  type SavedResearchReport, type SavedResearchReportMetadata } from '../api';
import { Button } from './button';
import { quoteContextWarning } from './research-citation-audit';

export function completeReportSourceContext(context: ResearchReport['entries'][number]['sourceContext']): boolean {
  return !!context && !context.omittedLines && context.lines.length > 0 && context.lines.every(line => !line.truncated);
}

export function uniqueReportQuote(context: ResearchReport['entries'][number]['quoteContext']): boolean {
  return !!context && (context.kind === 'complete-lines' || context.kind === 'partial-lines') && !context.additionalMatches;
}

export function reportMatchesEntries(report: ResearchReport, entries: ResearchReportEntry[]): boolean {
  return report.entries.length === entries.length && report.entries.every((result, index) => {
    const entry = entries[index];
    return !!entry && result.claim === entry.claim && result.quote === entry.quote &&
      result.citation.sourceId === entry.citation.sourceId && result.citation.sha256 === entry.citation.sha256 &&
      result.citation.startLine === entry.citation.startLine && result.citation.endLine === entry.citation.endLine &&
      /^[a-f0-9]{64}$/u.test(result.reviewKey);
  });
}

export function reportSourcesCurrent(entries: ResearchReportEntry[], sources: RemoteResearchSource[]): boolean {
  return entries.every(entry => sources.some(source => source.sourceId === entry.citation.sourceId && source.sha256 === entry.citation.sha256));
}

export function researchReportDraftKey(title: string, entries: ResearchReportEntry[]): string {
  return JSON.stringify([title, entries]);
}

export function researchCreateAttempt(previous: { body: string; key: string } | null, body: string, makeKey: () => string) {
  return previous?.body === body ? previous : { body, key: makeKey() };
}

/** Each review is bound by the gateway to the exact text and source version. */
export function ResearchReportPanel({ client, projectId, sources, entries, onChange }: {
  client: ReturnType<typeof createApi> | null; projectId: string; sources: RemoteResearchSource[];
  entries: ResearchReportEntry[]; onChange: (entries: ResearchReportEntry[]) => void;
}) {
  const [draft, setDraft] = useState<ResearchReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [title, setTitle] = useState('Research report');
  const [saved, setSaved] = useState<SavedResearchReport | null>(null);
  const [reports, setReports] = useState<SavedResearchReportMetadata[] | null>(null);
  const [loadTarget, setLoadTarget] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SavedResearchReportMetadata | null>(null);
  const [saveConflict, setSaveConflict] = useState(false);
  const [latestForReview, setLatestForReview] = useState<SavedResearchReport | null>(null);
  const pending = useRef<AbortController | null>(null);
  const loadedDraft = useRef<{ key: string; report: ResearchReport } | null>(null);
  const createAttempt = useRef<{ body: string; key: string } | null>(null);
  const confirmationCancel = useRef<HTMLButtonElement>(null);
  const refreshReports = useRef<HTMLButtonElement>(null);
  const confirmationTrigger = useRef<HTMLButtonElement | null>(null);
  const restoreConfirmation = useRef(false);
  useLayoutEffect(() => {
    if (loadTarget || deleteTarget) {
      confirmationCancel.current?.focus();
    } else if (restoreConfirmation.current) {
      restoreConfirmation.current = false;
      const target = confirmationTrigger.current;
      confirmationTrigger.current = null;
      if (document.activeElement === document.body || document.activeElement === null) {
        (target?.isConnected ? target : refreshReports.current)?.focus();
      }
    }
  }, [loadTarget, deleteTarget]);
  function closeConfirmation() {
    restoreConfirmation.current = true;
    setLoadTarget(null); setDeleteTarget(null);
  }
  function handleConfirmationKey(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && !busy) {
      event.preventDefault(); event.stopPropagation(); closeConfirmation();
    }
  }
  const current = reportSourcesCurrent(entries, sources);
  const contentKey = JSON.stringify(entries.map(({ claim, quote, citation }) => [claim, quote, citation]));
  const unchanged = !!saved && researchReportDraftKey(saved.title, saved.entries) === researchReportDraftKey(title, entries);
  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, []);
  useEffect(() => {
    pending.current?.abort(); pending.current = null;
    setBusy(false);
    const loaded = loadedDraft.current;
    setDraft(loaded?.key === contentKey ? loaded.report : null);
    if (!loaded || loaded.key !== contentKey) setMessage('');
    loadedDraft.current = null;
  }, [contentKey, current]);

  function decide(index: number, decision: 'accept' | 'reject') {
    const result = draft?.entries[index];
    if (!result || result.status !== 'supported-quote' || busy || !current ||
        (decision === 'accept' && (result.claimEvidence === 'contradicted-statement' || !uniqueReportQuote(result.quoteContext) || !completeReportSourceContext(result.sourceContext)))) return;
    // Preserve the existing draft and its keys while updating only the review.
    const updated = entries.map((entry, i) => i === index ? { ...entry, review: { key: result.reviewKey, decision } } : entry);
    onChange(updated);
  }

  async function savedAction(action: 'list' | 'save' | 'load' | 'latest' | 'finalize', id?: string) {
    if (!client || pending.current) return;
    const controller = new AbortController(); pending.current = controller; setBusy(true); setMessage('');
    try {
      if (action === 'list') {
        const result = await client.researchReports(projectId, controller.signal);
        if (!controller.signal.aborted) { setReports(result.reports.filter(item => item.projectId === projectId)); setMessage('Saved reports refreshed.'); }
        return;
      }
      let result: SavedResearchReport;
      if ((action === 'load' || action === 'latest') && id) result = await client.researchReport(projectId, id, controller.signal);
      else if (action === 'finalize' && saved && unchanged) result = await client.finalizeResearchReport(projectId, saved.id, saved.revision, controller.signal);
      else if (action === 'save' && title.trim() && entries.length) {
        if (saved?.state === 'draft') result = await client.updateResearchReport(projectId, saved.id, saved.revision, title.trim(), entries, controller.signal);
        else {
          createAttempt.current = researchCreateAttempt(createAttempt.current, researchReportDraftKey(title.trim(), entries), () => crypto.randomUUID());
          result = await client.createResearchReport(projectId, title.trim(), entries, createAttempt.current.key, controller.signal);
        }
      } else return;
      if (controller.signal.aborted) return;
      if (result.projectId !== projectId || (id && result.id !== id) ||
          (action === 'finalize' && (result.state !== 'final' || !result.receiptSha256))) throw new Error('Invalid report');
      if (action === 'save') createAttempt.current = null;
      if (action === 'latest') {
        setLatestForReview(result); setMessage('Latest version loaded for comparison. Your edits are preserved.'); return;
      }
      setSaved(result); setTitle(result.title);
      if (action === 'load') {
        loadedDraft.current = { key: JSON.stringify(result.entries.map(({ claim, quote, citation }) => [claim, quote, citation])), report: result.report };
        onChange(result.entries);
      }
      setDraft(result.report);
      setSaveConflict(false); setLatestForReview(null);
      if (loadTarget) closeConfirmation();
      setReports(previous => previous
        ? [result, ...previous.filter(item => item.id !== result.id)].map(({ id, projectId, title, revision, state, createdAt, updatedAt, finalizedAt }) =>
          ({ id, projectId, title, revision, state, createdAt, updatedAt, finalizedAt })) : previous);
      setMessage(action === 'load' ? 'Saved report loaded.' : action === 'finalize' ? 'Final report and receipt saved.' : 'Report draft saved.');
    } catch (error) {
      if (!controller.signal.aborted) {
        const conflict = error instanceof ApiError && error.status === 409;
        const createConflict = conflict && action === 'save' && saved?.state !== 'draft';
        if (createConflict) createAttempt.current = null;
        setSaveConflict(conflict && !createConflict && !!saved);
        setMessage(createConflict ? 'The save request conflicts with an earlier request. Your edits are preserved. Refresh saved reports before saving again.'
          : conflict ? 'The report changed or needs review. Your edits are preserved. Refresh saved reports to review the latest version.'
          : 'Could not access the saved report. Check the connection and try again.');
      }
    } finally { if (pending.current === controller) { pending.current = null; setBusy(false); } }
  }

  function keepEditsOnLatest() {
    if (!latestForReview || latestForReview.state !== 'draft') return;
    setSaved(latestForReview); setLatestForReview(null); setSaveConflict(false);
    setMessage('Your edits are preserved against the latest revision. Review them before saving.');
  }

  function downloadSaved() {
    if (!saved || saved.state !== 'final' || !saved.receiptSha256) return;
    const url = URL.createObjectURL(new Blob([saved.report.markdown], { type: 'text/markdown;charset=utf-8' }));
    try {
      const link = document.createElement('a'); link.href = url; link.download = 'echa-research-report.md';
      document.body.appendChild(link); link.click(); link.remove();
    } finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
    setMessage('Saved final report downloaded.');
  }

  async function downloadDocument(format: 'pdf' | 'docx' | 'pptx') {
    if (!client || !saved || saved.state !== 'final' || !saved.receiptSha256 || pending.current) return;
    const controller = new AbortController(); pending.current = controller; setBusy(true); setMessage('');
    try {
      const { blob, fileName } = await client.downloadResearchReportDocument(projectId, saved.id, saved.revision, format, controller.signal);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement('a'); link.href = url; link.download = fileName;
        document.body.appendChild(link); link.click(); link.remove();
      } finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
      setMessage(`Verified ${format.toUpperCase()} document downloaded.`);
    } catch { if (!controller.signal.aborted) setMessage('Document export could not be verified. Check the saved report and try again.'); }
    finally { if (pending.current === controller) { pending.current = null; setBusy(false); } }
  }

  async function deleteSaved() {
    if (!client || !deleteTarget || pending.current) return;
    const controller = new AbortController(); pending.current = controller; setBusy(true); setMessage('');
    try {
      const result = await client.deleteResearchReport(projectId, deleteTarget.id, deleteTarget.revision, controller.signal);
      if (controller.signal.aborted) return;
      if (!result.deleted) throw new Error('Invalid deletion response');
      setReports(previous => previous?.filter(item => item.id !== deleteTarget.id) ?? null);
      if (saved?.id === deleteTarget.id) { setSaved(null); setSaveConflict(false); setLatestForReview(null); }
      closeConfirmation(); setMessage('Saved report and its receipt deleted. Current editor text is preserved.');
    } catch {
      if (!controller.signal.aborted) setMessage('Could not confirm deletion. Refresh saved reports before retrying.');
    } finally { if (pending.current === controller) { pending.current = null; setBusy(false); } }
  }

  async function prepare(mode: 'draft' | 'final') {
    if (!client || pending.current || !entries.length || !current) return;
    const controller = new AbortController(); pending.current = controller; setBusy(true); setMessage('');
    try {
      const result = await client.prepareResearchReport(projectId, mode, entries, controller.signal);
      if (controller.signal.aborted) return;
      if (result.mode !== mode || !reportMatchesEntries(result, entries)) throw new Error('Invalid report');
      if (mode === 'draft') {
        setDraft(result); setMessage('Draft checked. Review each claim and its quoted source.');
      } else {
        if (!result.ready || result.claimConflicts?.length || result.entries.some(entry => entry.status !== 'supported-quote' || entry.claimEvidence === 'contradicted-statement' || entry.review !== 'accepted' || !uniqueReportQuote(entry.quoteContext) || !completeReportSourceContext(entry.sourceContext))) throw new Error('Report not ready');
        const url = URL.createObjectURL(new Blob([result.markdown], { type: 'text/markdown;charset=utf-8' }));
        try {
          const link = document.createElement('a'); link.href = url; link.download = 'echa-research-report.md';
          document.body.appendChild(link); link.click(); link.remove();
        } finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
        setMessage('Reviewed report downloaded.');
      }
    } catch { if (!controller.signal.aborted) setMessage('Could not prepare the report. Check the sources and reviews, then try again.'); }
    finally { if (pending.current === controller) { pending.current = null; setBusy(false); } }
  }

  // The current draft can be reconstructed from its last audit after each
  // decision. Changed claims or references always require a fresh audit.
  const reviewed = draft && reportMatchesEntries(draft, entries) ? draft : null;
  return <section aria-labelledby="research-report-title">
    <h4 id="research-report-title">Cited research report</h4>
    {!!reviewed?.sourceGroups?.length && <div role="note" aria-label="Source independence observations"><strong>Source independence</strong><ul>
      {reviewed.sourceGroups.map(group => <li key={`${group.kind}:${group.sourceIndexes.join(',')}`}>
        Sources {group.sourceIndexes.map(index => index + 1).join(', ')} {group.kind === 'shared-origin'
          ? 'share a recorded HTTPS host after removing the www prefix' : 'have identical saved text hashes'}. These sources do not establish independent confirmation.
      </li>)}
    </ul></div>}
    {!!reviewed?.claimConflicts?.length && <div role="alert"><strong>Conflicting claims</strong><ul>
      {reviewed.claimConflicts.map(({ firstIndex, secondIndex }) => <li key={`${firstIndex}-${secondIndex}`}>
        Claims {firstIndex + 1} and {secondIndex + 1} have opposing explicit statements. Revise or attribute them before finalizing.
      </li>)}
    </ul></div>}
    <p>Add claims from citation checks. Review each quotation and its relationship to the claim before downloading a Markdown report. A matching quote does not establish factual accuracy.</p>
    <label>Report title <input value={title} maxLength={200} disabled={busy} onChange={event => setTitle(event.target.value)} /></label>
    <div>
      <Button ref={refreshReports} type="button" variant="outline" disabled={!client || busy} onClick={() => void savedAction('list')}>Refresh saved reports</Button>{' '}
      <Button type="button" variant="outline" disabled={!client || busy || !current || !entries.length || !title.trim() || unchanged || saveConflict}
        onClick={() => void savedAction('save')}>{saved?.state === 'draft' ? 'Save report changes' : 'Save report draft'}</Button>{' '}
      <Button type="button" disabled={!client || busy || !current || !unchanged || saved?.state !== 'draft' ||
        !!saved.report.claimConflicts?.length || saved.report.entries.some(entry => entry.status !== 'supported-quote' || entry.claimEvidence === 'contradicted-statement' || entry.review !== 'accepted' || !uniqueReportQuote(entry.quoteContext) || !completeReportSourceContext(entry.sourceContext))}
        onClick={() => void savedAction('finalize')}>Finalize saved report</Button>
    </div>
    {saved && <p>Saved report · revision {saved.revision} · {saved.state}{!unchanged && ' · Unsaved changes'}
      {saved.receiptSha256 && <> · Receipt SHA-256 {saved.receiptSha256}</>}</p>}
    {saveConflict && saved && <div role="group" aria-label="Resolve report conflict">
      <Button type="button" variant="outline" disabled={busy} onClick={() => void savedAction('latest', saved.id)}>Review latest revision</Button>
      {latestForReview && <><p>Latest revision {latestForReview.revision} · {latestForReview.title} · {latestForReview.state}</p>
        <ol>{latestForReview.entries.map((entry, index) => <li key={index}>{entry.claim} · {entry.quote}</li>)}</ol>
        {latestForReview.state === 'draft' && <Button type="button" onClick={keepEditsOnLatest}>Keep edits on latest revision</Button>}
        <Button type="button" variant="outline" disabled={busy} onClick={() => void savedAction('load', latestForReview.id)}>Discard edits and load latest</Button></>}
    </div>}
    {saved?.state === 'final' && <div role="group" aria-label="Download final report">
      <Button type="button" variant="outline" disabled={busy} onClick={downloadSaved}>Download saved final receipt</Button>{' '}
      <Button type="button" variant="outline" disabled={busy} onClick={() => void downloadDocument('pdf')}>Download report PDF</Button>{' '}
      <Button type="button" variant="outline" disabled={busy} onClick={() => void downloadDocument('docx')}>Download report DOCX</Button>{' '}
      <Button type="button" variant="outline" disabled={busy} onClick={() => void downloadDocument('pptx')}>Download report PPTX</Button>
    </div>}
    {reports && (reports.length ? <ul aria-label="Saved research reports">{reports.map(report => <li key={report.id}>
      {report.title} · revision {report.revision} · {report.state}{' '}
      <Button type="button" variant="outline" disabled={busy} onClick={event => {
        if ((entries.length || saved) && !unchanged) { confirmationTrigger.current = event.currentTarget; setLoadTarget(report.id); }
        else void savedAction('load', report.id);
      }}>Open {report.title}</Button>{' '}
      <Button type="button" variant="outline" disabled={busy} onClick={event => {
        confirmationTrigger.current = event.currentTarget; setDeleteTarget(report);
      }}>Delete {report.title}</Button>
    </li>)}</ul> : <p role="status">No saved reports.</p>)}
    {loadTarget && <div role="group" aria-label="Confirm report replacement" onKeyDown={handleConfirmationKey}><p>Opening a report replaces the current unsaved edits.</p>
      <Button ref={confirmationCancel} type="button" variant="outline" onClick={closeConfirmation}>Keep current edits</Button>{' '}
      <Button type="button" variant="destructive" disabled={busy} onClick={() => void savedAction('load', loadTarget)}>Discard edits and open</Button></div>}
    {deleteTarget && <div role="group" aria-label="Confirm report deletion" onKeyDown={handleConfirmationKey}><p>Delete {deleteTarget.title} and its saved receipt? This cannot be undone.</p>
      <Button ref={confirmationCancel} type="button" variant="outline" disabled={busy} onClick={closeConfirmation}>Cancel deletion</Button>{' '}
      <Button type="button" variant="destructive" disabled={busy} onClick={() => void deleteSaved()}>Confirm report deletion</Button></div>}
    {!entries.length && <p role="status">No claims added yet.</p>}
    {!current && <p role="alert">A saved source changed or was removed. Remove the affected claim and add it again from the current source.</p>}
    {entries.length > 0 && <ol aria-label="Report claims">{entries.map((entry, index) => {
      const audit = reviewed?.entries[index];
      const source = reviewed?.sources.find(item => item.sourceId === entry.citation.sourceId && item.sha256 === entry.citation.sha256);
      return <li key={index}>
        <strong>{entry.claim}</strong><blockquote>{entry.quote}</blockquote>
        <p>Source {entry.citation.sourceId} · lines {entry.citation.startLine}–{entry.citation.endLine} · SHA-256 {entry.citation.sha256}</p>
        {source && <div aria-label={`Source provenance for claim ${index + 1}`}>
          <p>Published {source.publishedAt ?? 'unknown'}{source.publishedAt && ` · ${source.publicationBasis === 'article-jsonld' ? 'publisher article metadata' : 'publisher page metadata'}`}</p>
          <p>Retrieved {source.fetchedAt ?? 'unknown'}{source.modifiedAt && ` · Modified ${source.modifiedAt}`}</p>
        </div>}
        {audit && <p>{audit.status} · {entry.review?.key === audit.reviewKey ? entry.review.decision : 'pending review'}</p>}
        {audit && <p>{audit.claimEvidence === 'verbatim-statement' ? 'Claim matches a complete source line.' :
          audit.claimEvidence === 'contradicted-statement' ? 'Claim and cited source line have opposing explicit statements. Revise the claim or choose another source.' :
          audit.claimEvidence === 'review-required' ? 'Claim requires interpretation or paraphrase review.' : 'Claim evidence is unverified.'}</p>}
        {audit && quoteContextWarning(audit.quoteContext) && <p role="note">{quoteContextWarning(audit.quoteContext)}</p>}
        {audit?.quoteContext?.kind === 'ambiguous' && <p role="alert">Remove this claim and add it again with a narrower source line range that contains one occurrence.</p>}
        {audit?.sourceContext && <div aria-label={`Verified source context for claim ${index + 1}`}>
          <strong>Source context</strong>
          <p>Read the surrounding lines before deciding whether this quotation supports the claim.</p>
          <ol aria-label="Source lines">{audit.sourceContext.lines.map((line, position) => <li key={line.number}>
            {position > 0 && line.number !== audit.sourceContext!.lines[position - 1]!.number + 1 && <p>Some source lines are omitted.</p>}
            <span>Line {line.number}{line.number >= entry.citation.startLine && line.number <= entry.citation.endLine ? ' · cited' : ''}</span>
            {' · '}<span>{line.text || '(blank line)'}</span>{line.truncated && <span> · line shortened or sanitized</span>}
          </li>)}</ol>
          {audit.sourceContext.omittedLines && <p>Some source lines are omitted from this preview.</p>}
        </div>}
        {audit?.status === 'supported-quote' && !audit.sourceContext && <p>Source context is unavailable in this saved review. Check the report draft again to refresh it.</p>}
        {audit && audit.status === 'supported-quote' && <div>
          <Button type="button" variant="outline" disabled={busy || !current || audit.claimEvidence === 'contradicted-statement' || !uniqueReportQuote(audit.quoteContext) || !completeReportSourceContext(audit.sourceContext)}
            onClick={() => decide(index, 'accept')}>Accept claim {index + 1}</Button>{' '}
          <Button type="button" variant="outline" disabled={busy || !current} onClick={() => decide(index, 'reject')}>Reject claim {index + 1}</Button>
        </div>}
        <Button type="button" variant="outline" disabled={busy} onClick={() => onChange(entries.filter((_, i) => i !== index))}>Remove claim {index + 1}</Button>
      </li>;
    })}</ol>}
    <Button type="button" variant="outline" disabled={!client || !entries.length || !current || busy} onClick={() => void prepare('draft')}>Check report draft</Button>{' '}
    <Button type="button" disabled={!client || !current || busy || !reviewed || !!reviewed.claimConflicts?.length || reviewed.entries.some((entry, index) =>
      entry.status !== 'supported-quote' || entry.claimEvidence === 'contradicted-statement' || !uniqueReportQuote(entry.quoteContext) || !completeReportSourceContext(entry.sourceContext) || entries[index]?.review?.key !== entry.reviewKey || entries[index]?.review?.decision !== 'accept')}
      onClick={() => void prepare('final')}>Download reviewed report</Button>
    {busy && <p role="status">Preparing report…</p>}
    {message && <p role="status">{message}</p>}
  </section>;
}
