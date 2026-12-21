import { useEffect, useRef, useState } from 'react';
import { ApiError, type createApi, type ResearchSearchPlan, type ResearchSearchResult } from '../api';
import { Button } from './button';

type Result = ResearchSearchResult & { matchedQueries: number[] };
type SearchResult = { queries: Array<{ query: string; state: 'complete' | 'unavailable' }>; results: Result[] };

/** Origins describe URL breadth only. Multiple origins can share a publisher. */
export function researchResultOrigin(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.origin : null;
  } catch { return null; }
}

/** A deep search sends only the queries reviewed in this panel. */
export function ResearchMultipleSearch({ client, projectId, plan, allowed, onReview }: {
  client: ReturnType<typeof createApi> | null; projectId: string; plan: ResearchSearchPlan;
  allowed: boolean; onReview: (url: string) => void;
}) {
  return <MultipleSearch key={JSON.stringify([projectId, plan])} {...{ client, projectId, plan, allowed, onReview }} />;
}

function MultipleSearch({ client, projectId, plan, allowed, onReview }: Parameters<typeof ResearchMultipleSearch>[0]) {
  const [selected, setSelected] = useState(() => plan.queries.map(item => item.query));
  const [review, setReview] = useState<string[] | null>(null);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, []);
  useEffect(() => {
    if (!allowed) {
      pending.current?.abort(); pending.current = null;
      setBusy(false); setReview(null); setResult(null); setError('');
    }
  }, [allowed]);

  async function search() {
    if (!client || !allowed || !review || pending.current) return;
    const controller = new AbortController(); pending.current = controller; setBusy(true); setError(''); setResult(null);
    try {
      const response = await client.searchResearchMultiple(projectId, review, controller.signal);
      if (!controller.signal.aborted) { setResult(response); setReview(null); }
    } catch (problem) {
      if (!controller.signal.aborted) {
        setReview(null);
        setError(problem instanceof ApiError && problem.status === 403 ? 'Project privacy does not allow this search.'
          : 'Deep search could not be completed. Check the search service and try again.');
      }
    } finally { if (pending.current === controller) { pending.current = null; setBusy(false); } }
  }
  function cancel() {
    pending.current?.abort(); pending.current = null; setBusy(false); setReview(null);
    setError('Search cancellation requested.');
  }
  const valid = selected.length > 0 && selected.every(query => !!query.trim()) &&
    new Set(selected.map(query => query.trim().normalize('NFKC').toLocaleLowerCase('en-US'))).size === selected.length;
  return <section aria-labelledby="deep-search-title">
    <h4 id="deep-search-title">Deep search</h4>
    <p>Review up to four queries before sending them to the configured search service. Results show which queries found each source.</p>
    {selected.map((query, index) => <div className="projects-create" key={index}>
      <label htmlFor={`deep-query-${index}`}>Query {index + 1}</label>
      <input id={`deep-query-${index}`} value={query} maxLength={300} autoComplete="off" disabled={!allowed || busy}
        onChange={event => { setSelected(current => current.map((item, i) => i === index ? event.target.value : item)); setReview(null); setResult(null); }} />
      <Button type="button" variant="outline" disabled={!allowed || busy || selected.length === 1} onClick={() => {
        setSelected(current => current.filter((_, i) => i !== index)); setReview(null); setResult(null);
      }}>Remove query {index + 1}</Button>
    </div>)}
    <Button type="button" variant="outline" disabled={!allowed || busy || selected.length >= 4} onClick={() => {
      setSelected(current => [...current, '']); setReview(null); setResult(null);
    }}>Add query</Button>{' '}
    <Button type="button" disabled={!allowed || busy || !valid} onClick={() => { setReview(selected.map(query => query.trim())); setResult(null); setError(''); }}>
      Review deep search
    </Button>
    {review && !busy && <div role="group" aria-label="Confirm deep search">
      <p>Send these queries to the search service?</p><ol>{review.map(query => <li key={query}>{query}</li>)}</ol>
      <Button type="button" disabled={!allowed} onClick={() => void search()}>Confirm deep search</Button>{' '}
      <Button type="button" variant="outline" onClick={() => setReview(null)}>Cancel deep search review</Button>
    </div>}
    {busy && <div><p role="status">Searching reviewed queries…</p><Button type="button" variant="outline" onClick={cancel}>Cancel deep search</Button></div>}
    {error && <p role="alert">{error}</p>}
    {result && <>
      <p role="status">{result.queries.every(item => item.state === 'unavailable') ? 'All queries were unavailable. Check the search service and retry.'
        : result.queries.some(item => item.state === 'unavailable') ? 'Some queries were unavailable. Available results are shown.' : 'Deep search completed.'}</p>
      {result.queries.map((item, index) => <p className="help-text" key={index}>Query {index + 1} · {item.state} · {item.query}</p>)}
      {result.results.length > 0 && <p className="help-text">
        {new Set(result.results.map(item => researchResultOrigin(item.url)).filter(Boolean)).size} distinct HTTPS origins in these results.
        {' '}Different origins may share a publisher.
      </p>}
      {result.results.length ? <ul className="project-content-list" aria-label="Deep search results">{result.results.map(item =>
        <li key={item.url}><strong>{item.title}</strong><p className="help-text">{item.url}</p><p>{item.snippet}</p>
          {researchResultOrigin(item.url) && <p className="help-text">Origin {researchResultOrigin(item.url)}</p>}
          <p className="help-text">Found by queries {item.matchedQueries.map(index => index + 1).join(', ')}</p>
          <Button type="button" variant="outline" disabled={!allowed} onClick={() => onReview(item.url)}>Review source</Button></li>)}</ul>
        : result.queries.some(item => item.state === 'complete') ? <p>No matching sources found.</p> : null}
    </>}
  </section>;
}
