import { useId, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, type createApi } from '../api';
import { projectExecutionSettingsQueryOptions, type ProjectExecutionSettings } from '../project-execution-settings';
import { Button } from './button';

export function ProjectExecutionSettingsControl({ client, projectId }: { client: ReturnType<typeof createApi> | null; projectId: string }) {
  const id = useId(), cache = useQueryClient();
  const options = projectExecutionSettingsQueryOptions(client, projectId);
  const query = useQuery(options);
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [failed, setFailed] = useState(false);

  async function save(maxSteps: number) {
    const current = query.data;
    if (!client || !current || pending.current || !Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 12) return;
    pending.current = true; setSaving(true); setNotice(''); setFailed(false);
    try {
      await cache.cancelQueries({ queryKey: options.queryKey, exact: true });
      const result = await client.saveProjectExecutionSettings(projectId, { maxSteps, revision: current.revision });
      await cache.cancelQueries({ queryKey: options.queryKey, exact: true });
      cache.setQueryData<ProjectExecutionSettings>(options.queryKey, previous => previous && previous.revision > result.revision ? previous : result);
      setNotice('Project execution settings saved.');
    } catch (error) {
      setFailed(true);
      setNotice(error instanceof ApiError && error.status === 409 ? 'Execution settings changed elsewhere. Review the refreshed value.' :
        'Could not confirm the setting was saved. Review the refreshed value.');
      await cache.invalidateQueries({ queryKey: options.queryKey, exact: true });
    } finally { pending.current = false; setSaving(false); }
  }

  return <section className="project-privacy" aria-labelledby={`${id}-title`}>
    <div className="project-privacy-heading"><div><p className="projects-eyebrow">EXECUTION CONTROLS</p>
      <h3 id={`${id}-title`}>Project execution budget</h3><p>Limit model turns for each native plan step.</p></div></div>
    {query.isLoading && <p role="status">Loading execution settings…</p>}
    {query.isError && <div role="alert">Could not load execution settings. <Button variant="outline" onClick={() => void query.refetch()}>Try again</Button></div>}
    {query.data && <div className="project-privacy-options">
      <label htmlFor={`${id}-steps`}>Maximum turns per plan step</label>
      <select id={`${id}-steps`} value={query.data.maxSteps} disabled={saving || query.isError} onChange={event => void save(Number(event.target.value))}>
        {Array.from({ length: 12 }, (_, index) => index + 1).map(value => <option key={value} value={value}>{value} {value === 1 ? 'turn' : 'turns'}</option>)}
      </select>
      <p>Runs may use fewer steps. A custom limit restricts Codex execution when its step count cannot be enforced.</p>
    </div>}
    {saving && <p role="status">Saving execution settings…</p>}
    {notice && <p role={failed ? 'alert' : 'status'}>{notice}</p>}
  </section>;
}
