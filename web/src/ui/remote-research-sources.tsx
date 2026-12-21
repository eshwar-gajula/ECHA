import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, type createApi, type RemoteResearchSource, type ResearchSearchPlan, type ResearchSearchResult } from '../api';
import { Button } from './button';
import { ResearchComparisonPanel } from './research-comparison';
import { ResearchReportManagement } from './research-report-management';
import { ResearchMultipleSearch } from './research-multiple-search';
import { ResearchSourceRecheck } from './research-source-recheck';
import { filterResearchSources, ResearchSourceSearch } from './research-source-search';
import { shouldRestoreConfirmationFocus } from './inbox-focus';

export function researchSourceError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'RESEARCH_ACCESS_RESTRICTED') return 'The source requires access or denies this request. ECHA cannot read it. Use an accessible source or provide an authorized local copy.';
    if (error.code === 'RESEARCH_SOURCE_UNAVAILABLE') return 'The source could not be retrieved. Check the URL or use another accessible source.';
    if (error.status === 403) return 'This project does not allow remote research. Review project privacy settings.';
    if (error.status === 400) return 'The source URL or consent was rejected. Check the URL and try again.';
    if (error.status === 409) return 'The source changed or the project source limit was reached. Refresh the list.';
    if (error.status === 401) return 'Reconnect to ECHA to continue.';
  }
  return 'Could not complete the research source request. Check the connection and try again.';
}

export function publicationLabel(source: Pick<RemoteResearchSource, 'publishedAt' | 'publicationBasis' | 'fetchedAt'>): string {
  const { publishedAt, publicationBasis, fetchedAt } = source;
  if (!publishedAt || !['publisher-meta', 'article-jsonld'].includes(publicationBasis ?? '') ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(publishedAt)) return 'Publication date unknown';
  const date = Date.parse(publishedAt), fetched = Date.parse(fetchedAt);
  if (!Number.isFinite(date) || !Number.isFinite(fetched) || date > fetched || date < Date.UTC(1990, 0, 1) ||
      new Date(date).toISOString() !== publishedAt) return 'Publication date unknown';
  return `Publisher-declared publication ${publishedAt.slice(0, 10)} · ${publicationBasis === 'article-jsonld' ? 'article JSON-LD' : 'page metadata'}`;
}

/** Search discloses the reviewed query to the configured search service. Results never fetch automatically. */
function ResearchSearch({ client, projectId, allowed, canPlan, onReview }: {
  client: ReturnType<typeof createApi> | null; projectId: string; allowed: boolean; canPlan: boolean; onReview: (url: string) => void;
}) {
  const service = useQuery({ queryKey: ['projects', projectId, 'research-search-status'], enabled: !!client && allowed,
    queryFn: ({ signal }) => client!.researchSearchStatus(projectId, signal) });
  const available = allowed && !!client && !service.isError && service.data?.configured === true;
  const [query, setQuery] = useState('');
  const [objective, setObjective] = useState('');
  const [plan, setPlan] = useState<ResearchSearchPlan | null>(null);
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState('');
  const planRequest = useRef<AbortController | null>(null);
  const [review, setReview] = useState<string | null>(null);
  const [results, setResults] = useState<ResearchSearchResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => { pending.current?.abort(); pending.current = null; planRequest.current?.abort(); planRequest.current = null; }, []);
  useEffect(() => {
    if (!allowed) {
      pending.current?.abort(); pending.current = null;
      setBusy(false); setReview(null); setResults(null); setNotice(''); setError('');
    }
  }, [allowed]);
  useEffect(() => {
    if (!canPlan) {
      planRequest.current?.abort(); planRequest.current = null;
      setPlanning(false); setPlan(null); setPlanError(''); setObjective('');
    }
  }, [canPlan]);
  async function preparePlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || !canPlan || !objective.trim() || planRequest.current) return;
    const controller = new AbortController(); planRequest.current = controller;
    setPlanning(true); setPlan(null); setPlanError('');
    try {
      const result = await client.planResearchSearch(projectId, objective.trim(), controller.signal);
      if (!controller.signal.aborted) setPlan(result);
    } catch {
      if (!controller.signal.aborted) setPlanError('Could not prepare search suggestions. Remove sensitive information and try again.');
    } finally {
      if (planRequest.current === controller) { planRequest.current = null; setPlanning(false); }
    }
  }
  async function search() {
    if (!client || !available || !review || pending.current) return;
    const controller = new AbortController(); pending.current = controller;
    setBusy(true); setError(''); setNotice(''); setResults(null);
    try {
      const response = await client.searchResearch(projectId, review, controller.signal);
      if (!controller.signal.aborted) { setResults(response.results); setReview(null); setNotice('Search completed. Review any source before fetching it.'); }
    } catch (problem) {
      if (!controller.signal.aborted) {
        const code = problem instanceof ApiError ? problem.code : '';
        setError(code === 'RESEARCH_SEARCH_NOT_CONFIGURED' ? 'The local search service is not configured.'
          : code === 'RESEARCH_SEARCH_QUERY_INVALID' ? 'The search query was rejected. Remove sensitive information and try again.'
          : problem instanceof ApiError && problem.status === 403 ? 'Project privacy does not allow this search.'
          : 'Search could not be completed. Check the local search service and try again.');
        setReview(null);
      }
    } finally { if (pending.current === controller) { pending.current = null; setBusy(false); } }
  }
  function cancel() {
    pending.current?.abort(); pending.current = null; setBusy(false); setReview(null);
    setNotice('Search cancellation requested.');
  }
  return <section aria-labelledby="research-search-title">
    <h4 id="research-search-title">Search for sources</h4>
    <p>Search sends your query to the configured SearXNG service, which may forward it to search engines. Avoid sensitive information.</p>
    {allowed && service.isLoading && <p role="status">Checking search service…</p>}
    {allowed && service.isError && <p role="alert">Could not check the search service. <Button type="button" variant="outline" onClick={() => void service.refetch()}>Retry search status</Button></p>}
    {allowed && !service.isError && service.data?.configured === false && <p role="status">The local search service is not configured.</p>}
    <form className="projects-create" onSubmit={event => void preparePlan(event)}>
      <div><label htmlFor="research-objective">Research objective</label>
        <input id="research-objective" value={objective} maxLength={300} autoComplete="off" disabled={!canPlan || planning}
          onChange={event => { setObjective(event.target.value); setPlan(null); setPlanError(''); }} /></div>
      <Button type="submit" disabled={!canPlan || planning || !objective.trim()}>Prepare search suggestions</Button>
    </form>
    <p className="help-text">Suggestions are prepared locally. Choose or edit a query, then review it before searching.</p>
    {planning && <p role="status">Preparing suggestions…</p>}
    {planError && <p role="alert">{planError}</p>}
    {plan && <ul className="project-content-list" aria-label="Suggested research queries">{plan.queries.map((item, index) =>
      <li key={`${index}-${item.query}`}><span>{item.purpose === 'objective' ? 'Original objective' : 'Focused query'} · {item.query}</span>{' '}
        <Button type="button" variant="outline" disabled={!canPlan || busy} onClick={() => {
          setQuery(item.query); setReview(null); setResults(null); setNotice(''); setError('');
          document.getElementById('research-search-query')?.focus();
        }}>Use query {index + 1}</Button></li>)}</ul>}
    {plan && <ResearchMultipleSearch client={client} projectId={projectId} plan={plan} allowed={available && !busy} onReview={onReview} />}
    <form className="projects-create" onSubmit={event => {
      event.preventDefault(); if (available && query.trim() && !busy) { setReview(query.trim()); setError(''); setNotice(''); setResults(null); }
    }}>
      <div><label htmlFor="research-search-query">Research search query</label>
        <input id="research-search-query" value={query} maxLength={300} autoComplete="off" disabled={!canPlan || busy}
          onChange={event => { setQuery(event.target.value); setReview(null); setResults(null); setNotice(''); setError(''); }} /></div>
      <Button type="submit" disabled={!available || busy || !query.trim()}>Review search</Button>
    </form>
    {review && !busy && <div role="group" aria-label="Confirm research search"><p>Send this query to the search service?</p>
      <p className="help-text">{review}</p>
      <Button type="button" disabled={!available} onClick={() => void search()}>Confirm search</Button>{' '}
      <Button type="button" variant="outline" onClick={() => setReview(null)}>Cancel search review</Button></div>}
    {busy && <div><p role="status">Searching…</p><Button type="button" variant="outline" onClick={cancel}>Cancel search</Button></div>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {results && (results.length ? <ul className="project-content-list" aria-label="Research search results">{results.map(result =>
      <li key={result.url}><strong>{result.title}</strong><p className="help-text">{result.url}</p>
        <p>{result.snippet}</p>{result.engines.length > 0 && <p className="help-text">Search engines · {result.engines.join(', ')}</p>}
        <Button type="button" variant="outline" disabled={!allowed} onClick={() => onReview(result.url)}>Review source</Button></li>)}</ul>
      : <p role="status">No matching sources found.</p>)}
  </section>;
}

/** Project-scoped source management. Network fetch requires a separate explicit confirmation. */
export function RemoteResearchSources({ client, projectId, focusRequested = false, onFocused }: {
  client: ReturnType<typeof createApi> | null; projectId: string; focusRequested?: boolean; onFocused?: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const section = useRef<HTMLElement>(null);
  const reviewOpener = useRef<HTMLElement | null>(null);
  const removalOpener = useRef<HTMLElement | null>(null);
  const focusRequest = useRef<{ target: HTMLElement | null; fallback: string } | null>(null);
  const [focusSequence, setFocusSequence] = useState(0);
  function requestFocus(target: HTMLElement | null, fallback: string) {
    focusRequest.current = { target, fallback };
    setFocusSequence(value => value + 1);
  }
  useLayoutEffect(() => {
    const request = focusRequest.current;
    if (!request) return;
    focusRequest.current = null;
    const target = request.target?.isConnected ? request.target : section.current?.querySelector<HTMLElement>(request.fallback);
    target?.focus();
  }, [focusSequence]);
  function openReview(value: string) {
    reviewOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setReviewUrl(value);
    requestFocus(null, '[aria-label="Confirm remote fetch"] button');
  }
  function closeReview() {
    setReviewUrl(null);
    requestFocus(reviewOpener.current, '#remote-research-url');
  }
  function openRemoval(id: string) {
    removalOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDeleteId(id);
    requestFocus(null, '[aria-label="Confirm source removal"] button:last-child');
  }
  function closeRemoval() {
    const id = deleteId;
    setDeleteId(null);
    requestFocus(removalOpener.current, id ? `[data-remove-source-id="${CSS.escape(id)}"]` : '#saved-research-sources-title');
  }
  useEffect(() => {
    if (focusRequested && heading.current) { heading.current.focus(); onFocused?.(); }
  }, [focusRequested, onFocused]);
  const cache = useQueryClient();
  const key = ['projects', projectId, 'remote-research'] as const;
  const privacy = useQuery({ queryKey: ['projects', projectId, 'privacy'], enabled: !!client,
    queryFn: ({ signal }) => client!.projectPrivacy(projectId, signal) });
  const sources = useQuery({ queryKey: key, enabled: !!client,
    queryFn: ({ signal }) => client!.researchSources(projectId, signal) });
  const [url, setUrl] = useState('');
  const [sourceSearch, setSourceSearch] = useState('');
  const visibleSources = filterResearchSources(sources.data?.sources ?? [], sourceSearch);
  const [reviewUrl, setReviewUrl] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, []);
  const allowed = privacy.data?.privacy === 'cloud-assisted' && !privacy.isError;
  useEffect(() => { if (!allowed) setReviewUrl(null); }, [allowed]);

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setNotice('');
    try {
      const parsed = new URL(url.trim());
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) throw new Error();
      if (allowed) openReview(parsed.href);
    } catch { setError('Enter an HTTPS URL without credentials or a fragment.'); }
  }

  async function change(kind: 'add' | 'delete', value: string) {
    if (!client || pending.current || (kind === 'add' && !allowed)) return;
    const controller = new AbortController(); pending.current = controller;
    setBusy(true); setError(''); setNotice('');
    try {
      if (kind === 'add') await client.addResearchSource(projectId, value, controller.signal);
      else await client.deleteResearchSource(projectId, value, controller.signal);
      if (controller.signal.aborted) return;
      setNotice(kind === 'add' ? 'Research source saved.' : 'Research source removed.');
      if (kind === 'add') { setUrl(''); setReviewUrl(null); } else setDeleteId(null);
      const group = section.current?.querySelector(kind === 'add' ? '[aria-label="Confirm remote fetch"]' : '[aria-label="Confirm source removal"]') ?? null;
      if (shouldRestoreConfirmationFocus(document.activeElement, kind === 'add' ? reviewOpener.current : removalOpener.current, group, document.body)) {
        requestFocus(null, kind === 'add' ? '#remote-research-url' : '#saved-research-sources-title');
      }
    } catch (problem) {
      if (!controller.signal.aborted) {
        setError(researchSourceError(problem));
        const group = section.current?.querySelector(kind === 'add' ? '[aria-label="Confirm remote fetch"]' : '[aria-label="Confirm source removal"]') ?? null;
        if (shouldRestoreConfirmationFocus(document.activeElement, kind === 'add' ? reviewOpener.current : removalOpener.current, group, document.body)) {
          requestFocus(null, kind === 'add' ? '[aria-label="Confirm remote fetch"] button' : '[aria-label="Confirm source removal"] button');
        }
      }
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(false); void cache.invalidateQueries({ queryKey: key }); }
    }
  }

  function cancel() {
    pending.current?.abort(); pending.current = null; setBusy(false); setReviewUrl(null); setDeleteId(null);
    setNotice('Cancellation requested. Refreshing the saved source list.');
    requestFocus(null, '#remote-research-url');
    void cache.invalidateQueries({ queryKey: key });
  }

  return <section ref={section} className="project-privacy" aria-labelledby="remote-research-title">
    <div className="project-privacy-heading"><div><p className="projects-eyebrow">RESEARCH</p>
      <h3 id="remote-research-title" ref={heading} tabIndex={-1}>Remote research sources</h3>
      <p>Save a public HTTPS page for this project’s research. Fetching sends the URL to its host and stores a local source snapshot. Up to three redirects on the same HTTPS origin may be followed.</p></div></div>
    {privacy.isLoading && <p role="status">Checking project privacy…</p>}
    {privacy.isError && <p role="alert">Could not check project privacy. <Button variant="outline" size="sm" onClick={() => void privacy.refetch()}>Retry privacy check</Button></p>}
    {!privacy.isLoading && !privacy.isError && !allowed && <p role="status">Remote fetching requires cloud-assisted project privacy. Change it in Project privacy to continue.</p>}
    <ResearchSearch client={client} projectId={projectId} allowed={allowed} canPlan={!!client && !!privacy.data && !privacy.isError} onReview={value => {
      try {
        const parsed = new URL(value);
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash || parsed.search) throw new Error();
        if (allowed && !busy) { setUrl(parsed.href); openReview(parsed.href); setError(''); setNotice(''); }
      } catch { setError('This search result is not an eligible HTTPS source.'); }
    }} />
    <form className="projects-create" onSubmit={review}>
      <div><label htmlFor="remote-research-url">Public HTTPS source URL</label><input id="remote-research-url" type="url" value={url}
        maxLength={2048} onChange={event => { setUrl(event.target.value); setReviewUrl(null); }} disabled={!allowed || busy} autoComplete="off" /></div>
      <Button type="submit" disabled={!allowed || busy || !url.trim()}>Review source</Button>
    </form>
    {reviewUrl && <div role="group" aria-label="Confirm remote fetch"><p>Fetch this URL and save its contents for this project? Same-origin HTTPS redirects may be followed. The final URL is recorded with the snapshot.</p><p className="help-text">{reviewUrl}</p>
      <Button type="button" disabled={busy || !allowed} onClick={() => void change('add', reviewUrl)}>Confirm fetch and save</Button>{' '}
      <Button type="button" variant="outline" disabled={busy} onClick={closeReview}>Cancel review</Button></div>}
    {busy && <div><p role="status">Processing source…</p><Button type="button" variant="outline" size="sm" onClick={cancel}>Cancel request</Button></div>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <h4 id="saved-research-sources-title" tabIndex={-1}>Saved sources</h4>
    {!sources.isLoading && !sources.isError && !!sources.data?.sources.length && <ResearchSourceSearch value={sourceSearch}
      count={visibleSources.length} total={sources.data.sources.length} onChange={setSourceSearch} />}
    {sources.isLoading ? <p role="status">Loading sources…</p> : sources.isError ? <p role="alert">Could not load sources. <Button variant="outline" size="sm" onClick={() => void sources.refetch()}>Try again</Button></p>
      : !sources.data?.sources.length ? <p role="status">No remote sources saved.</p>
      : visibleSources.length === 0 ? <p role="status">No saved sources match your search.</p>
      : <ul className="project-content-list" aria-label="Saved remote research sources">{visibleSources.map(source => <li key={source.sourceId}>
        <strong>{source.title || 'Untitled source'}</strong><p className="help-text">{source.url}</p>
        <p className="help-text">Fetched {Number.isFinite(Date.parse(source.fetchedAt)) ? new Date(source.fetchedAt).toLocaleString() : 'at an unknown time'} · {source.bytes} bytes · SHA-256 {source.sha256}</p>
        {source.modifiedAt && <p className="help-text">Source modified {Number.isFinite(Date.parse(source.modifiedAt)) ? new Date(source.modifiedAt).toLocaleString() : 'at an unknown time'}</p>}
        <p className="help-text">{publicationLabel(source)}</p>
        <ResearchSourceRecheck client={client} projectId={projectId} source={source} allowed={allowed && !busy}
          onUseUrl={value => { if (allowed && !busy) { setUrl(value); openReview(value); setError(''); setNotice(''); } }} />
        {deleteId === source.sourceId ? <div role="group" aria-label="Confirm source removal"><p>Remove this saved source?</p>
          <Button type="button" variant="destructive" disabled={busy} onClick={() => void change('delete', source.sourceId)}>Confirm removal</Button>{' '}
          <Button type="button" variant="outline" disabled={busy} onClick={closeRemoval}>Cancel removal</Button></div>
          : <Button type="button" variant="outline" size="sm" disabled={busy} data-remove-source-id={source.sourceId} aria-label={`Remove source: ${source.title || source.url}`} onClick={() => openRemoval(source.sourceId)}>Remove source</Button>}
      </li>)}</ul>}
    {allowed && sources.data && <ResearchComparisonPanel client={client} projectId={projectId} sources={sources.data.sources} />}
    {!privacy.isLoading && !privacy.isError && !allowed && <ResearchReportManagement key={projectId} client={client} projectId={projectId} />}
  </section>;
}
