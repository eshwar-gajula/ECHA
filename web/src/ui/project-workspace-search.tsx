import { useRef } from 'react';
import { Search } from 'lucide-react';
import type { Project } from '../api';
import { Button } from './button';

/** Match project names and IDs without changing the selected workspace. */
export function filterProjectWorkspaces(projects: readonly Project[], search: string): Project[] {
  const query = search.trim().toLocaleLowerCase();
  return projects.filter(project => !query || project.name.toLocaleLowerCase().includes(query) || project.id.toLocaleLowerCase().includes(query));
}

export function ProjectWorkspaceSearch({ search, count, total, onSearch }: {
  search: string; count: number; total: number; onSearch: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return <section className="project-workspace-search" aria-label="Find project workspaces">
    <label htmlFor="project-workspace-search"><Search aria-hidden="true" />Find a project workspace</label>
    <div className="project-workspace-search-controls">
      <input ref={input} id="project-workspace-search" type="search" value={search} onChange={event => onSearch(event.target.value)}
        placeholder="Search by project name or ID" aria-describedby="project-workspace-search-status" />
      {search.length > 0 && <Button type="button" variant="outline" onClick={() => { input.current?.focus(); onSearch(''); }}>Clear search</Button>}
    </div>
    <p id="project-workspace-search-status" role="status" aria-live="polite">Showing {count} of {total} project {total === 1 ? 'workspace' : 'workspaces'}.</p>
  </section>;
}
