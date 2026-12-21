import { useId, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, type createApi } from '../api';
import { projectRepositoryBindingQueryOptions, type ProjectRepositoryBinding } from '../project-repository-binding';
import { Button } from './button';

export function ProjectRepositoryControl({ client, projectId }: { client: ReturnType<typeof createApi> | null; projectId: string }) {
  const id = useId(), cache = useQueryClient();
  const options = projectRepositoryBindingQueryOptions(client, projectId), query = useQuery(options);
  const [path, setPath] = useState(''), [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(''), [failed, setFailed] = useState(false);
  const pending = useRef(false);
  async function save(workspaceRoot: string | null) {
    const current = query.data;
    if (!client || !current || pending.current || (workspaceRoot !== null && (!workspaceRoot || workspaceRoot.length > 4096))) return;
    pending.current = true; setSaving(true); setNotice(''); setFailed(false);
    try {
      await cache.cancelQueries({ queryKey: options.queryKey, exact: true });
      const result = await client.saveProjectRepositoryBinding(projectId, { workspaceRoot, revision: current.revision });
      await cache.cancelQueries({ queryKey: options.queryKey, exact: true });
      cache.setQueryData<ProjectRepositoryBinding>(options.queryKey, previous => previous && previous.revision > result.revision ? previous : result);
      setPath(''); setNotice(workspaceRoot ? 'Project repository connected.' : 'Project repository disconnected.');
    } catch (error) {
      setFailed(true);
      setNotice(error instanceof ApiError && error.status === 409 && error.code === 'REPOSITORY_BINDING_CONFLICT'
        ? 'The repository connection changed elsewhere. Review the refreshed connection.'
        : error instanceof ApiError && error.status === 403 ? 'Choose a repository inside the authorized workspace folder.'
        : error instanceof ApiError && error.status === 409 ? 'The folder could not be verified as a Git repository root.'
        : 'Could not confirm the repository connection. Review the refreshed connection.');
      await cache.invalidateQueries({ queryKey: options.queryKey, exact: true });
    } finally { pending.current = false; setSaving(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void save(path.trim()); }
  return <section className="project-privacy" aria-labelledby={`${id}-title`}>
    <div className="project-privacy-heading"><div><p className="projects-eyebrow">WORKSPACE CONNECTION</p>
      <h3 id={`${id}-title`}>Project repository</h3>
      <p>Connect a Git repository inside the authorized workspace folder for explicit task runs.</p></div></div>
    {query.isLoading && <p role="status">Loading repository connection…</p>}
    {query.isError && <div role="alert">Could not load the repository connection. <Button variant="outline" onClick={() => void query.refetch()}>Try again</Button></div>}
    {query.data && <>
      <p role="status">{query.data.configured ? `Connected repository: ${query.data.name} · Revision ${query.data.revision}` : 'No repository connected.'}</p>
      <form className="project-privacy-options" onSubmit={submit}>
        <label htmlFor={`${id}-path`}>Repository folder</label>
        <input id={`${id}-path`} value={path} maxLength={4096} onChange={event => setPath(event.target.value)}
          placeholder="Absolute path inside the authorized workspace" autoComplete="off" disabled={saving || query.isError} />
        <div className="tasks-review-actions">
          <Button type="submit" disabled={saving || query.isError || !path.trim()}>{query.data.configured ? 'Replace repository' : 'Connect repository'}</Button>
          {query.data.configured && <Button type="button" variant="outline" disabled={saving || query.isError} onClick={() => void save(null)}>Disconnect repository</Button>}
        </div>
      </form>
    </>}
    {saving && <p role="status">Saving repository connection…</p>}
    {notice && <p role={failed ? 'alert' : 'status'}>{notice}</p>}
  </section>;
}
