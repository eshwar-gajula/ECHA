import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { createApi, ProjectArtifactMetadata } from '../api';
import { Button } from './button';

export function ArtifactLibrarySearch({ projectId, client, activeId, disabled, onSelect }: {
  projectId: string; client: ReturnType<typeof createApi>; activeId: string | null; disabled: boolean;
  onSelect: (item: ProjectArtifactMetadata, trigger: HTMLButtonElement) => void;
}) {
  const [input, setInput] = useState(''), [query, setQuery] = useState<string | null>(null);
  const results = useInfiniteQuery({ queryKey: ['artifact-library-search', projectId, query], initialPageParam: null as string | null,
    enabled: query !== null, queryFn: ({ pageParam, signal }) => client.searchProjectArtifacts(projectId, query ?? '', pageParam, signal),
    getNextPageParam: page => page.nextCursor ?? undefined, maxPages: 20 });
  const items = results.data?.pages.flatMap(page => page.artifacts) ?? [];
  return <section aria-label="Search saved documents" className="artifact-library-search">
    <form onSubmit={event => { event.preventDefault(); setQuery(input.trim()); }}>
      <label>Search document names and text<input value={input} maxLength={120} onChange={event => setInput(event.target.value)} /></label>
      <Button type="submit" variant="outline">Search documents</Button>
      {query !== null && <Button type="button" variant="ghost" onClick={() => { setQuery(null); setInput(''); }}>Close search</Button>}
    </form>
    {query !== null && <>
      {results.isLoading && <p role="status">Searching documents…</p>}
      {results.isError && <p role="alert">Could not search documents. <Button variant="outline" onClick={() => void results.refetch()}>Retry</Button></p>}
      {!results.isLoading && !results.isError && !items.length && <p role="status">No matching documents.</p>}
      <ul aria-label="Document search results" className="artifacts-document-list">{items.map(item => <li key={item.id}>
        <button type="button" className={`artifacts-document${activeId === item.id ? ' selected' : ''}`} aria-current={activeId === item.id ? 'page' : undefined}
          disabled={disabled} onClick={event => onSelect(item, event.currentTarget)}><span><strong>{item.name}</strong><small>Revision {item.version}</small></span></button>
      </li>)}</ul>
      {results.hasNextPage && <Button type="button" variant="outline" disabled={results.isFetchingNextPage} onClick={() => void results.fetchNextPage()}>
        {results.isFetchingNextPage ? 'Loading…' : 'Load more documents'}</Button>}
    </>}
  </section>;
}
