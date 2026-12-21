import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { createApi, KnowledgeSource, RemoteResearchSource, ResearchCitationReference, ResearchComparison, ResearchReportEntry } from '../api';
import { Button } from './button';
import { ResearchCitationAuditForm } from './research-citation-audit';
import { ResearchReportPanel } from './research-report';

type SourceVersion = Pick<RemoteResearchSource, 'sourceId' | 'sha256'>;
export const researchComparisonKey = (projectId: string, selection: readonly SourceVersion[] = [], focus = '') =>
  ['projects', projectId, 'research-comparison', ...[...selection].sort((a, b) => a.sourceId.localeCompare(b.sourceId)).map(s => `${s.sourceId}:${s.sha256}`), `focus:${focus}`] as const;

export function newestResearchSelection(sources: readonly RemoteResearchSource[]): SourceVersion[] {
  return [...sources].sort((a, b) => Date.parse(b.fetchedAt) - Date.parse(a.fetchedAt) || b.sourceId.localeCompare(a.sourceId))
    .slice(0, 20).map(({ sourceId, sha256 }) => ({ sourceId, sha256 }));
}
export function researchSelectionCurrent(selection: readonly SourceVersion[], sources: readonly RemoteResearchSource[]): boolean {
  const current = new Map(sources.map(s => [s.sourceId, s.sha256]));
  return selection.length > 0 && selection.length <= 20 && new Set(selection.map(s => s.sourceId)).size === selection.length &&
    selection.every(s => current.get(s.sourceId) === s.sha256);
}

export function publicationLabel(publication: ResearchComparison['sources'][number]['publication'], fetchedAt?: string): string {
  if (!publication.date || !['publisher-metadata', 'search-index'].includes(publication.basis) ||
      !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d{3})?Z)?$/u.test(publication.date)) return 'Publication date unknown';
  const time = Date.parse(publication.date);
  const limit = fetchedAt === undefined ? Date.now() : Date.parse(fetchedAt);
  if (!Number.isFinite(time) || !Number.isFinite(limit) || time > limit || time < Date.UTC(1990, 0, 1) ||
      new Date(time).toISOString().slice(0, 10) !== publication.date.slice(0, 10)) return 'Publication date unknown';
  return `${new Date(time).toISOString().slice(0, 10)} · ${publication.basis === 'publisher-metadata' ? 'publisher metadata' : 'search index'}`;
}

/** Cached comparisons and all their preview references must still match the current saved versions. */
export function comparisonVersionsMatch(comparison: ResearchComparison, sources: RemoteResearchSource[], selection?: readonly SourceVersion[]): boolean {
  const current = new Map(sources.map(source => [source.sourceId, source.sha256]));
  const matches = (source: { sourceId: string; sha256: string } | null | undefined) => !!source && current.get(source.sourceId) === source.sha256;
  const expected = selection ?? sources.slice(0, 20);
  if (selection && !researchSelectionCurrent(selection, sources)) return false;
  const selected = new Set(expected.map(s => s.sourceId));
  const selectedMatch = (source: SourceVersion | null | undefined) => !!source && selected.has(source.sourceId) && matches(source);
  return comparison.sources.length === expected.length && comparison.sources.every(matches) &&
    expected.every(source => comparison.sources.some(entry => entry.sourceId === source.sourceId && entry.sha256 === source.sha256)) &&
    (comparison.focusCoverage ?? []).every(selectedMatch) &&
    (comparison.passageOverlaps ?? []).every(entry => entry.supports.every(selectedMatch)) &&
    comparison.disagreements.every(entry => entry.statements.every(statement => selectedMatch(statement.support) && statement.sourceId === statement.support?.sourceId)) &&
    comparison.passageComparisons.every(entry => entry.statements.every(statement => selectedMatch(statement.support)));
}

/** Select an exact line range from the verified preview before checking a quote. */
function PreviewCitationPicker({ preview, onPick }: {
  preview: KnowledgeSource; onPick: (citation: ResearchCitationReference, quote: string, trigger: HTMLButtonElement) => void;
}) {
  const [start, setStart] = useState(preview.startLine);
  const [end, setEnd] = useState(preview.startLine);
  const valid = Number.isSafeInteger(start) && Number.isSafeInteger(end) &&
    start >= preview.startLine && end >= start && end <= preview.endLine && end - start < 200;
  const quote = valid ? preview.content.split(/\r?\n/u).slice(start - preview.startLine, end - preview.startLine + 1).join('\n').trim() : '';
  return <fieldset>
    <legend>Choose lines for citation review</legend>
    <label>First line <input type="number" min={preview.startLine} max={preview.endLine} value={start || ''}
      onChange={event => setStart(Number(event.target.value))} /></label>{' '}
    <label>Last line <input type="number" min={preview.startLine} max={preview.endLine} value={end || ''}
      onChange={event => setEnd(Number(event.target.value))} /></label>{' '}
    <Button type="button" variant="outline" disabled={!valid || quote.length < 8 || quote.length > 4000}
      onClick={event => onPick({ sourceId: preview.sourceId, sha256: preview.sha256, startLine: start, endLine: end }, quote, event.currentTarget)}>
      Check selected lines
    </Button>
  </fieldset>;
}

/** Compare only saved snapshots. Observations are evidence cues, and do not establish truth. */
export function ResearchComparisonPanel({ client, projectId, sources }: {
  client: ReturnType<typeof createApi> | null; projectId: string; sources: RemoteResearchSource[];
}) {
  return <ResearchComparisonWorkspace key={projectId} client={client} projectId={projectId} sources={sources} />;
}

function ResearchComparisonWorkspace({ client, projectId, sources }: {
  client: ReturnType<typeof createApi> | null; projectId: string; sources: RemoteResearchSource[];
}) {
  const cache = useQueryClient();
  const [selection, setSelection] = useState<SourceVersion[] | null>(null);
  const [requestedSelection, setRequestedSelection] = useState<SourceVersion[] | null>(null);
  const [focus, setFocus] = useState('');
  const [requestedFocus, setRequestedFocus] = useState('');
  const cleanFocus = focus.trim();
  const selected = selection ?? newestResearchSelection(sources);
  const selectionKey = JSON.stringify(researchComparisonKey(projectId, selected, cleanFocus));
  const requested = !!requestedSelection && JSON.stringify(researchComparisonKey(projectId, requestedSelection, requestedFocus)) === selectionKey;
  const currentSelection = researchSelectionCurrent(selected, sources);
  const [preview, setPreview] = useState<KnowledgeSource | null>(null);
  const [previewBusy, setPreviewBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [audit, setAudit] = useState<{ citation: ResearchCitationReference; quote: string } | null>(null);
  const [reportEntries, setReportEntries] = useState<ResearchReportEntry[]>([]);
  const pending = useRef<AbortController | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const auditTrigger = useRef<HTMLButtonElement | null>(null);
  const previewHeading = useRef<HTMLHeadingElement | null>(null);
  const restoreFocus = useRef(false);
  const comparison = useQuery({ queryKey: researchComparisonKey(projectId, selected, cleanFocus), enabled: !!client && requested && currentSelection,
    queryFn: ({ signal }) => client!.compareResearch(projectId, signal, selected.map(s => s.sourceId), cleanFocus), staleTime: 0 });
  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, []);
  useEffect(() => {
    pending.current?.abort(); pending.current = null; trigger.current = null; auditTrigger.current = null; restoreFocus.current = false;
    setPreview(null); setPreviewBusy(null); setError(''); setAudit(null);
  }, [sources]);
  useLayoutEffect(() => {
    if (preview) { previewHeading.current?.focus(); return; }
    if (restoreFocus.current && !previewBusy) {
      restoreFocus.current = false;
      if (trigger.current?.isConnected) trigger.current.focus();
      trigger.current = null;
    }
  }, [preview, previewBusy, error]);
  const current = new Map(sources.map(source => [source.sourceId, source]));
  const valid = requested && currentSelection && comparison.data ? comparisonVersionsMatch(comparison.data, sources, selected) : false;
  async function open(sourceId: string, sha256: string, button: HTMLButtonElement, startLine?: number, endLine?: number) {
    if (!client || current.get(sourceId)?.sha256 !== sha256) return;
    trigger.current = button; restoreFocus.current = false;
    pending.current?.abort();
    const controller = new AbortController(); pending.current = controller;
    setPreview(null); setPreviewBusy(sourceId); setError('');
    try {
      const result = await client.openKnowledgeSource(projectId, sourceId, sha256, startLine, endLine, controller.signal);
      if (!controller.signal.aborted && result.source.sourceId === sourceId && result.source.sha256 === sha256 &&
          (startLine === undefined || result.source.startLine === startLine) &&
          (endLine === undefined || result.source.endLine === endLine)) setPreview(result.source);
      else if (!controller.signal.aborted) { restoreFocus.current = true; setError('The source changed. Refresh the comparison.'); }
    } catch { if (!controller.signal.aborted) { restoreFocus.current = true; setError('Could not open this source version. Refresh the comparison.'); } }
    finally { if (pending.current === controller) { pending.current = null; setPreviewBusy(null); } }
  }
  function refresh() {
    pending.current?.abort(); pending.current = null; trigger.current = null; restoreFocus.current = false;
    setPreview(null); setPreviewBusy(null); setError(''); setAudit(null);
    if (!currentSelection) return;
    if (requested) void comparison.refetch(); else { setRequestedFocus(cleanFocus); setRequestedSelection([...selected]); }
  }
  function changeSelection(next: SourceVersion[] | null) {
    pending.current?.abort(); pending.current = null;
    setSelection(next); setRequestedSelection(null); setPreview(null); setPreviewBusy(null); setAudit(null); setError('');
  }
  function toggleSource(source: RemoteResearchSource) {
    if (selected.some(s => s.sourceId === source.sourceId)) changeSelection(selected.filter(s => s.sourceId !== source.sourceId));
    else if (selected.length < 20) changeSelection([...selected, { sourceId: source.sourceId, sha256: source.sha256 }]);
  }
  function closePreview() {
    restoreFocus.current = true;
    setPreview(null);
  }
  function openAudit(citation: ResearchCitationReference, quote: string, button: HTMLButtonElement) {
    auditTrigger.current = button;
    setAudit({ citation, quote });
  }
  function closeAudit() {
    const button = auditTrigger.current;
    auditTrigger.current = null;
    setAudit(null);
    window.requestAnimationFrame(() => {
      if (button?.isConnected && document.activeElement === document.body) button.focus();
    });
  }
  return <section aria-labelledby="research-comparison-title">
    <h4 id="research-comparison-title">Compare saved sources</h4>
    <p>Review date provenance, observed evidence cues and differing statements in saved snapshots. These cues do not establish credibility or truth.</p>
    <fieldset>
      <legend>Sources to compare</legend>
      <p>Choose up to 20 saved sources. The newest 20 are selected by default. {selected.length} selected.</p>
      <div className="knowledge-actions">
        <Button type="button" variant="outline" onClick={() => changeSelection(null)}>Use newest 20</Button>{' '}
        <Button type="button" variant="outline" onClick={() => changeSelection([])}>Clear selection</Button>{' '}
        <Button type="button" variant="outline" disabled={!client} onClick={() => void cache.invalidateQueries({ queryKey: ['projects', projectId, 'remote-research'] })}>Refresh saved sources</Button>
      </div>
      <ul aria-label="Choose saved sources">{[...sources].sort((a, b) => Date.parse(b.fetchedAt) - Date.parse(a.fetchedAt) || b.sourceId.localeCompare(a.sourceId)).map(source => {
        const chosen = selected.find(s => s.sourceId === source.sourceId);
        return <li key={source.sourceId}><label><input type="checkbox" checked={!!chosen} disabled={!chosen && selected.length >= 20}
          onChange={() => toggleSource(source)} /> {source.title || source.url} · {source.url}
          {chosen && chosen.sha256 !== source.sha256 && ' · version changed'}</label>
          {chosen && chosen.sha256 !== source.sha256 && <Button type="button" variant="outline" size="sm"
            onClick={() => changeSelection(selected.map(s => s.sourceId === source.sourceId ? { sourceId: source.sourceId, sha256: source.sha256 } : s))}>
            Use current version</Button>}</li>;
      })}</ul>
      {selected.filter(s => !sources.some(source => source.sourceId === s.sourceId)).map(source => <p key={source.sourceId}>
        Removed source {source.sourceId} <Button type="button" variant="outline" onClick={() => changeSelection(selected.filter(s => s.sourceId !== source.sourceId))}>Remove from selection</Button></p>)}
    </fieldset>
    <label>Focus comparison (optional) <input type="text" maxLength={300} value={focus} onChange={event => {
      setFocus(event.target.value); setRequestedSelection(null); pending.current?.abort(); pending.current = null;
      setPreview(null); setPreviewBusy(null); setAudit(null); setError('');
    }} /></label>
    <p>Enter distinctive words to compare relevant passages throughout each saved source. Leave blank to compare the beginning.</p>
    {!currentSelection && selected.length > 0 && <p role="status">A selected source changed or was removed. Select its current version or reset the selection before comparing.</p>}
    <Button type="button" variant="outline" disabled={!client || !currentSelection || comparison.isFetching} onClick={refresh}>
      {comparison.isFetching ? 'Comparing…' : requested ? 'Refresh comparison' : 'Compare sources'}</Button>
    {requested && comparison.isFetching && <p role="status">Comparing saved sources…</p>}
    {requested && comparison.isError && <p role="alert">Could not compare saved sources. Try again.</p>}
    {requested && comparison.data && !comparison.isFetching && !comparison.isError && !valid && <p role="status">Source versions changed. Refresh the comparison.</p>}
    {requested && valid && comparison.data && !comparison.isFetching && !comparison.isError && <>
      {comparison.data.focusCoverage && <ul aria-label="Focused passage coverage">{comparison.data.focusCoverage.map(coverage => <li key={coverage.sourceId}>
        {current.get(coverage.sourceId)?.title || coverage.sourceId} · {coverage.startLine && coverage.endLine
          ? `Lines ${coverage.startLine}–${coverage.endLine} of ${coverage.lineCount} · ${coverage.matchedTerms} matching terms`
          : 'No matching complete passage within the comparison budget'}
        {coverage.startLine && coverage.endLine && <Button type="button" variant="outline" size="sm"
          onClick={event => void open(coverage.sourceId, coverage.sha256, event.currentTarget, coverage.startLine!, coverage.endLine!)}>Preview focused passage</Button>}
      </li>)}</ul>}
      <ul aria-label="Source evidence observations">{comparison.data.sources.map(source => <li key={source.sourceId}>
        <strong>{current.get(source.sourceId)?.title || source.origin}</strong><p>{source.origin}</p>
        <p>Publication · {publicationLabel(source.publication, source.fetchedAt)}{source.publication.date && publicationLabel(source.publication, source.fetchedAt) !== 'Publication date unknown' && current.get(source.sourceId)?.publicationBasis === 'article-jsonld' ? ' · article JSON-LD' : ''}</p>
        <p>Modified · {source.modifiedAt || 'Unknown'} · Fetched · {source.fetchedAt}</p>
        {source.observations.length > 0 && <ul aria-label="Evidence observations">{source.observations.map((observation, index) => <li key={index}>{observation}</li>)}</ul>}
        <Button type="button" variant="outline" size="sm" onClick={event => void open(source.sourceId, source.sha256, event.currentTarget)}>
          {previewBusy === source.sourceId ? 'Opening…' : 'Preview saved source'}</Button>
      </li>)}</ul>
      <h5>Potential disagreements</h5>
      {comparison.data.disagreements.length ? <ul aria-label="Numeric disagreement cues">{comparison.data.disagreements.map((entry, index) => <li key={index}>
        <strong>{entry.subject} · {entry.unit}</strong><ul>{entry.statements.map(statement => <li key={`${statement.sourceId}:${statement.value}`}>
          <p>{current.get(statement.sourceId)?.title || statement.sourceId} · {statement.value}</p><blockquote>{statement.support.quote}</blockquote>
          <Button type="button" variant="outline" size="sm" disabled={current.get(statement.sourceId)?.sha256 !== statement.support.sha256}
            onClick={event => void open(statement.sourceId, statement.support.sha256, event.currentTarget, statement.support.startLine, statement.support.endLine)}>
            Preview numeric statement, line {statement.support.startLine}</Button>{' '}
          <Button type="button" variant="outline" size="sm" disabled={!client || current.get(statement.sourceId)?.sha256 !== statement.support.sha256}
            onClick={event => openAudit({ sourceId: statement.support.sourceId, sha256: statement.support.sha256,
              startLine: statement.support.startLine, endLine: statement.support.endLine }, statement.support.quote, event.currentTarget)}>Check citation quote</Button>
        </li>)}</ul>
      </li>)}</ul> : <p>No differing statements detected by the comparison.</p>}
      {comparison.data.sharedOrigins.length > 0 && <p>Sources sharing an origin may not be independent. Groups: {comparison.data.sharedOrigins.map(group => group.join(', ')).join(' · ')}</p>}
      <h5>Repeated passages across hosts</h5>
      <p>Matching sentences can result from copying or syndication. They do not establish independent confirmation.</p>
      {comparison.data.passageOverlaps?.length ? <ul aria-label="Repeated passage cues">{comparison.data.passageOverlaps.map((entry, index) => <li key={index}>
        <ul>{entry.supports.map(support => <li key={support.sourceId}>
          <p>{current.get(support.sourceId)?.title || support.sourceId}</p><blockquote>{support.quote}</blockquote>
          <Button type="button" variant="outline" size="sm" disabled={current.get(support.sourceId)?.sha256 !== support.sha256}
            onClick={event => void open(support.sourceId, support.sha256, event.currentTarget, support.startLine, support.endLine)}>
            Preview repeated passage, line {support.startLine}</Button>
          <Button type="button" variant="outline" size="sm" disabled={!client || current.get(support.sourceId)?.sha256 !== support.sha256}
            onClick={event => openAudit({ sourceId: support.sourceId, sha256: support.sha256, startLine: support.startLine, endLine: support.endLine }, support.quote, event.currentTarget)}>Check citation quote</Button>
        </li>)}</ul>
      </li>)}</ul> : <p>No cross-host repeated passages detected in the compared excerpts.</p>}
      <h5>Potential passage disagreements</h5>
      {comparison.data.passageComparisons.length ? <ul>{comparison.data.passageComparisons.map((entry, index) => <li key={index}>
        <strong>{entry.subject} · {entry.predicate}</strong><ul>{entry.statements.map((statement, statementIndex) => {
          const support = statement.support;
          const matches = current.get(support.sourceId)?.sha256 === support.sha256;
          return <li key={statementIndex}><p>{statement.polarity === 'negated' ? 'Negated' : 'Affirmed'} · {current.get(support.sourceId)?.title || support.sourceId}</p>
            <blockquote>{support.quote}</blockquote>
            <Button type="button" variant="outline" size="sm" disabled={!matches} onClick={event => void open(support.sourceId, support.sha256, event.currentTarget, support.startLine, support.endLine)}>
              Preview lines {support.startLine}–{support.endLine}</Button>
            <Button type="button" variant="outline" size="sm" disabled={!client || !matches}
              onClick={event => openAudit({ sourceId: support.sourceId, sha256: support.sha256, startLine: support.startLine, endLine: support.endLine }, support.quote, event.currentTarget)}>Check citation quote</Button></li>;
        })}</ul></li>)}</ul> : <p>No opposing passages detected by this comparison.</p>}
      {comparison.data.truncated && <p role="status">Comparison is bounded. Some sources or passages may be omitted.</p>}
    </>}
    {client && audit && current.get(audit.citation.sourceId)?.sha256 === audit.citation.sha256 &&
      <ResearchCitationAuditForm key={JSON.stringify([audit.citation, audit.quote])} client={client} projectId={projectId}
        citation={audit.citation} initialQuote={audit.quote} onClose={closeAudit} onAdd={entry => {
          if (reportEntries.length >= 20 || reportEntries.some(item => item.claim === entry.claim &&
            item.quote === entry.quote && item.citation.sourceId === entry.citation.sourceId &&
            item.citation.sha256 === entry.citation.sha256 && item.citation.startLine === entry.citation.startLine &&
            item.citation.endLine === entry.citation.endLine)) return false;
          setReportEntries(previous => [...previous, entry]); return true;
        }} />}
    {client && <ResearchReportPanel key={projectId} client={client} projectId={projectId} sources={sources}
      entries={reportEntries} onChange={setReportEntries} />}
    {previewBusy && <p role="status">Loading saved source preview…</p>}
    {error && <p role="alert">{error}</p>}
    {preview && current.get(preview.sourceId)?.sha256 === preview.sha256 && <section aria-label="Saved source preview" onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); closePreview(); } }}>
      <h5 ref={previewHeading} tabIndex={-1}>{preview.path}</h5><p>SHA-256 {preview.sha256} · Lines {preview.startLine}–{preview.endLine}</p>
      <pre tabIndex={0}>{preview.content}</pre>
      <PreviewCitationPicker key={`${preview.sourceId}:${preview.sha256}:${preview.startLine}`} preview={preview}
        onPick={openAudit} />
      <Button type="button" variant="outline" onClick={closePreview}>Close preview</Button></section>}
  </section>;
}
