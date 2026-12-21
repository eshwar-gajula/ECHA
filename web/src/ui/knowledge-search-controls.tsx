import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import type { createApi, SemanticKnowledgeStatus } from '../api';
import { Button } from './button';
import { Input } from './input';

export const semanticKnowledgeKey = (projectId: string) => ['project', projectId, 'semantic-knowledge'] as const;
export type KnowledgeSearchMode = 'lexical' | 'semantic' | 'hybrid';

export function semanticStatusDescription(status: SemanticKnowledgeStatus): string {
  if (status.configurationError) return 'Local semantic service configuration is invalid.';
  if (!status.configured) return 'Local semantic service is not configured.';
  if (status.state === 'missing') return 'Semantic index has not been built.';
  if (status.state === 'stale') return 'Semantic index is out of date. Rebuild it to search by meaning.';
  const details = [status.model, status.dimensions === undefined ? undefined : `${status.dimensions} dimensions`,
    status.chunks === undefined ? undefined : `${status.chunks} chunks`].filter(Boolean).join(' · ');
  return `Semantic index is ready${details ? ` · ${details}` : ''}.`;
}

type Props = {
  client: ReturnType<typeof createApi>;
  projectId: string;
  query: string;
  onQueryChange: (query: string) => void;
  mode: KnowledgeSearchMode;
  onModeChange: (mode: KnowledgeSearchMode) => void;
  onSearch: () => void;
  busy: boolean;
  hasDocuments: boolean;
};

/** Indexing is explicit because it sends indexed text to the configured local embedding model. */
export function KnowledgeSearchControls({ client, projectId, query, onQueryChange, mode, onModeChange, onSearch, busy, hasDocuments }: Props) {
  const cache = useQueryClient();
  const buildRequest = React.useRef<AbortController | null>(null);
  const [building, setBuilding] = React.useState(false);
  const [notice, setNotice] = React.useState('');
  const [buildError, setBuildError] = React.useState('');
  const status = useQuery({ queryKey: semanticKnowledgeKey(projectId),
    queryFn: ({ signal }) => client.knowledgeSemanticStatus(projectId, signal), staleTime: 0 });
  React.useEffect(() => () => { buildRequest.current?.abort(); buildRequest.current = null; }, []);
  React.useEffect(() => {
    if (mode !== 'lexical' && status.data && status.data.status.state !== 'ready') onModeChange('lexical');
  }, [mode, status.data, onModeChange]);

  function cancelBuild() {
    if (!buildRequest.current) return;
    buildRequest.current.abort(); buildRequest.current = null;
    setBuilding(false); setNotice('Cancellation requested. Checking the saved index status.');
    void status.refetch();
  }

  async function build() {
    if (buildRequest.current) return;
    const controller = new AbortController();
    buildRequest.current = controller;
    setBuilding(true); setNotice(''); setBuildError('');
    try {
      const result = await client.buildKnowledgeSemantic(projectId, controller.signal);
      if (buildRequest.current !== controller || controller.signal.aborted) return;
      cache.setQueryData(semanticKnowledgeKey(projectId), result);
      setNotice('Semantic index build completed.');
    } catch {
      if (!controller.signal.aborted && buildRequest.current === controller)
        setBuildError('Could not build the semantic index. Check the local embedding service and try again.');
    } finally {
      if (buildRequest.current === controller) { buildRequest.current = null; setBuilding(false); }
    }
  }

  const configured = status.data?.status.configured === true;
  const ready = configured && status.data?.status.state === 'ready';
  return <>
    <div className="semantic-knowledge-controls" role="group" aria-label="Semantic index">
      <p className="help-text">Build an optional local semantic index to find related passages by meaning. This uses the configured local embedding model.</p>
      {status.isPending ? <p className="help-text" role="status">Checking semantic index…</p>
        : status.isError ? <div><p role="alert">Could not check the semantic index.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void status.refetch()}>Retry status</Button></div>
        : <p className="help-text" role="status">{semanticStatusDescription(status.data.status)}</p>}
      <Button type="button" variant="outline" size="sm" disabled={building || !hasDocuments || !configured} aria-busy={building} onClick={() => void build()}>
        {building ? 'Building semantic index…' : ready || status.data?.status.state === 'stale' ? 'Rebuild semantic index' : 'Build semantic index'}
      </Button>
      {building && <Button type="button" variant="outline" size="sm" onClick={cancelBuild}>Cancel build</Button>}
      {notice && <p className="help-text" role="status">{notice}</p>}
      {buildError && <p className="alert" role="alert">{buildError}</p>}
    </div>
    <form className="knowledge-search" onSubmit={event => { event.preventDefault(); if (mode === 'lexical' || ready) onSearch(); }}>
      <label htmlFor="knowledge-query">Search indexed files</label>
      <Input id="knowledge-query" maxLength={200} value={query} onChange={event => onQueryChange(event.target.value)} placeholder="Search project sources" />
      <label htmlFor="knowledge-search-mode">Search method</label>
      <select id="knowledge-search-mode" value={mode} onChange={event => onModeChange(event.target.value as KnowledgeSearchMode)}>
        <option value="lexical">Keyword</option>
        <option value="semantic" disabled={!ready}>Meaning {ready ? '' : '(build index first)'}</option>
        <option value="hybrid" disabled={!ready}>Hybrid · keyword and meaning {ready ? '' : '(build index first)'}</option>
      </select>
      <Button variant="ghost" size="sm" type="submit" disabled={busy || !hasDocuments || !query.trim() || (mode !== 'lexical' && !ready)}>
        <Search aria-hidden="true" />{busy ? 'Searching…' : 'Search files'}
      </Button>
    </form>
  </>;
}
