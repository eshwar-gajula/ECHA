import { useRef } from 'react';
import type { RemoteResearchSource } from '../api';
import { Button } from './button';

/** Search saved metadata only. The comparison continues to use the full source list. */
export function filterResearchSources<T extends Pick<RemoteResearchSource, 'title' | 'url' | 'sha256'>>(sources: readonly T[], search: string): T[] {
  const query = search.trim().toLocaleLowerCase();
  return sources.filter(source => !query || [source.title, source.url, source.sha256].some(value => value?.toLocaleLowerCase().includes(query)));
}

export function ResearchSourceSearch({ value, count, total, onChange }: {
  value: string; count: number; total: number; onChange: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return <div className="research-source-search">
    <label htmlFor="research-source-search">Search saved sources</label>
    <div className="research-source-search-controls">
      <input ref={input} id="research-source-search" type="search" value={value} onChange={event => onChange(event.target.value)}
        placeholder="Search title, URL or SHA-256" aria-describedby="research-source-search-status" />
      {value && <Button type="button" variant="outline" onClick={() => { input.current?.focus(); onChange(''); }}>Clear source search</Button>}
    </div>
    <p id="research-source-search-status" role="status" aria-live="polite">Showing {count} of {total} saved sources.</p>
  </div>;
}
