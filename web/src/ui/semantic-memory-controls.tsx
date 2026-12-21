import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, type createApi, type MemoryItem, type SemanticMemoryStatus } from '../api';
import { createMemoryRequestScope } from './memory-request-scope';

export function semanticMemoryDescription(status: SemanticMemoryStatus): string {
  if (!status.configured) return 'Local semantic memory is not configured.';
  if (status.state === 'missing') return `No semantic index yet · ${status.memories} active memories.`;
  if (status.state === 'stale') return 'The semantic index is out of date. Rebuild it before searching by meaning.';
  return `Semantic index ready · ${status.memories} memories${status.model ? ` · ${status.model}` : ''}${status.dimensions ? ` · ${status.dimensions} dimensions` : ''}.`;
}

type Props = { client: ReturnType<typeof createApi>; projectId: string; revision: string; onSelect: (memory: MemoryItem) => void };

/** Remount on project change so results and in-flight requests cannot cross scopes. */
export function SemanticMemoryControls(props: Props) {
  return <SemanticMemoryControlsContent key={props.projectId} {...props} />;
}

function SemanticMemoryControlsContent({ client, projectId, revision, onSelect }: Props) {
  const [status, setStatus] = useState<SemanticMemoryStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [resultSet, setResultSet] = useState<{ revision: string; memories: MemoryItem[] } | null>(null);
  const results = resultSet?.revision === revision ? resultSet.memories : null;
  const [busy, setBusy] = useState<'build' | 'search' | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [scope] = useState(createMemoryRequestScope);

  useEffect(() => {
    const controller = new AbortController();
    setStatusError('');
    setStatus(null);
    client.semanticMemoryStatus(projectId, controller.signal).then(result => {
      if (!controller.signal.aborted) setStatus(result.status);
    }).catch(() => { if (!controller.signal.aborted) setStatusError('Could not check the local semantic index.'); });
    return () => controller.abort();
  }, [client, projectId, refresh, revision]);
  useEffect(() => {
    if (scope.setRevision(revision)) {
      setResultSet(null); setBusy(null); setNotice(''); setError('');
    }
  }, [revision, scope]);
  useEffect(() => () => scope.cancel(), [scope]);

  function cancel() {
    scope.cancel(); setBusy(null);
    setNotice('Cancellation requested. Checking the saved index status.'); setRefresh(value => value + 1);
  }

  async function run(kind: 'build' | 'search') {
    if (statusError || !status?.configured || (kind === 'search' && (status.state !== 'ready' || !query.trim()))) return;
    scope.setRevision(revision);
    const controller = scope.start();
    if (!controller) return;
    setBusy(kind); setError(''); setNotice('');
    try {
      if (kind === 'build') {
        const result = await client.buildSemanticMemory(projectId, controller.signal);
        if (controller.signal.aborted) return;
        setStatus(result.status); setResultSet(null); setNotice('Semantic memory index built.');
      } else {
        const result = await client.searchSemanticMemory(projectId, query.trim(), controller.signal);
        if (controller.signal.aborted) return;
        if (result.memories.some(memory => memory.projectId !== projectId)) throw new Error('MEMORY_SCOPE_INVALID');
        setResultSet({ revision, memories: result.memories }); setNotice('Semantic search completed.');
      }
    } catch (problem) {
      if (controller.signal.aborted) return;
      if (problem instanceof ApiError && ['SEMANTIC_MEMORY_STALE', 'SEMANTIC_MEMORY_CONFLICT', 'OLLAMA_MODEL_CHANGED'].includes(problem.code)) {
        setError('The memories or local model changed. Rebuild the index before searching.'); setResultSet(null); setRefresh(value => value + 1);
      } else if (problem instanceof ApiError && problem.code === 'SEMANTIC_MEMORY_EMPTY') {
        setError('Save a project memory before building the index.'); setRefresh(value => value + 1);
      } else setError(kind === 'build' ? 'Could not build the index. Check the local embedding service and try again.'
        : 'Could not search by meaning. Check the local embedding service and try again.');
    } finally { if (scope.isCurrent(controller)) { scope.finish(controller); setBusy(null); } }
  }

  function search(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void run('search'); }
  return <section className="memory-panel" aria-labelledby="semantic-memory-title">
    <div className="memory-panel-heading"><div><p className="memory-eyebrow">LOCAL SEARCH</p><h2 id="semantic-memory-title">Semantic memory</h2></div></div>
    <p className="memory-explanation">Build an optional index of this project’s active memories using the configured local embedding model. Searching by meaning sends the query to that local model.</p>
    {statusError ? <div><p role="alert" className="memory-error">{statusError}</p><button type="button" onClick={() => setRefresh(value => value + 1)}>Retry status</button></div>
      : status ? <p role="status" className="memory-explanation">{semanticMemoryDescription(status)}</p> : <p role="status">Checking semantic memory…</p>}
    <div className="memory-search-row">
      <button type="button" disabled={!!busy || !!statusError || !status?.configured || !status.memories} onClick={() => void run('build')}>
        {busy === 'build' ? 'Building…' : status?.state === 'missing' ? 'Build semantic memory index' : 'Rebuild semantic memory index'}
      </button>
      {busy && <button type="button" onClick={cancel}>Cancel {busy}</button>}
    </div>
    <form className="memory-search" onSubmit={search}>
      <label htmlFor="semantic-memory-query">Search memories by meaning</label>
      <div className="memory-search-row"><input id="semantic-memory-query" value={query} maxLength={4000}
        onChange={event => setQuery(event.target.value)} disabled={!!busy || !!statusError || status?.state !== 'ready' || !status.configured} />
        <button type="submit" disabled={!!busy || !!statusError || !query.trim() || status?.state !== 'ready' || !status.configured}>
          {busy === 'search' ? 'Searching…' : 'Search by meaning'}</button></div>
    </form>
    {error && <p role="alert" className="memory-error">{error}</p>}
    {notice && <p role="status" className="memory-status">{notice}</p>}
    {results && (results.length ? <ul className="memory-list" aria-label="Semantic memory results">{results.map(memory =>
      <li className="memory-card" key={memory.id}><p className="memory-content">{memory.content}</p>
        <button type="button" className="memory-forget" onClick={() => onSelect(memory)}>Show in saved memories</button></li>)}</ul>
      : <p className="memory-empty" role="status">No matching memories.</p>)}
  </section>;
}
