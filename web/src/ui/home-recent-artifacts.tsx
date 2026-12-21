import type { ProjectArtifactMetadata } from '../api';

type HomeArtifact = Pick<ProjectArtifactMetadata, 'id' | 'projectId' | 'name' | 'updatedAt' | 'version'>;

export function recentProjectArtifacts(artifacts: readonly HomeArtifact[], projectId: string | null | undefined): HomeArtifact[] {
  if (!projectId) return [];
  return [...new Map(artifacts.filter(item => item.projectId === projectId).map(item => [item.id, item])).values()]
    .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0) || a.id.localeCompare(b.id)).slice(0, 3);
}

export function HomeRecentArtifacts({ projectId, artifacts, loading, error, onRetry, onOpen, onOpenAll }: {
  projectId: string | null | undefined; artifacts: readonly HomeArtifact[]; loading: boolean; error: boolean;
  onRetry: () => void; onOpen: (id: string) => void; onOpenAll: () => void;
}) {
  if (!projectId) return null;
  const recent = recentProjectArtifacts(artifacts, projectId);
  return <section className="home-card home-completed-card" aria-labelledby="home-artifacts-title">
    <div className="home-card-heading"><div><p className="home-eyebrow">PROJECT OUTPUTS</p><h2 id="home-artifacts-title">Recent artifacts</h2></div>
      <button className="home-link" type="button" onClick={onOpenAll}>All artifacts</button></div>
    {loading && <p className="home-inline-status" role="status">Loading project artifacts…</p>}
    {error && <p className="home-agent-error" role="alert">Could not refresh project artifacts.{' '}
      <button className="home-inline-action" type="button" onClick={onRetry}>Retry artifacts</button></p>}
    {!loading && !error && recent.length === 0 && <p className="home-empty">Saved project artifacts will appear here.</p>}
    {recent.length > 0 && <ul className="home-task-list">{recent.map(item => {
      const date = new Date(item.updatedAt);
      return <li key={item.id}><button type="button" aria-label={`Open artifact: ${item.name}`} onClick={() => onOpen(item.id)}>
        <strong>{item.name}</strong><span className="home-event-detail">Revision {item.version}</span>
        <time dateTime={item.updatedAt}>{Number.isNaN(date.getTime()) ? 'Time unavailable' : date.toLocaleString()}</time>
      </button></li>;
    })}</ul>}
  </section>;
}
