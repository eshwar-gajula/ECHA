import { useId, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, type createApi } from '../api';
import { projectPermissionsQueryOptions, type ProjectPermissions, type ProjectPermissionValues } from '../project-permissions';
import { Button } from './button';

/** Project-specific controls are remounted when the selected project changes. */
export function ProjectPermissionsControl({ client, projectId }: { client: ReturnType<typeof createApi> | null; projectId: string }) {
  const id = useId();
  const cache = useQueryClient();
  const options = projectPermissionsQueryOptions(client, projectId);
  const query = useQuery(options);
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [failed, setFailed] = useState(false);

  async function save(values: ProjectPermissionValues) {
    const current = query.data;
    if (!client || !current || pending.current) return;
    pending.current = true;
    setSaving(true); setNotice(''); setFailed(false);
    try {
      await cache.cancelQueries({ queryKey: options.queryKey, exact: true });
      const result = await client.saveProjectPermissions(projectId, { ...values, revision: current.revision });
      await cache.cancelQueries({ queryKey: options.queryKey, exact: true });
      cache.setQueryData<ProjectPermissions>(options.queryKey, previous => previous && previous.revision > result.revision ? previous : result);
      setNotice('Project permissions saved.');
    } catch (error) {
      setFailed(true);
      setNotice(error instanceof ApiError && error.status === 409
        ? 'Permissions changed elsewhere. Review the refreshed settings before trying again.'
        : 'Could not confirm the permission change. Review the refreshed settings before trying again.');
      await cache.invalidateQueries({ queryKey: options.queryKey, exact: true });
    } finally { pending.current = false; setSaving(false); }
  }

  const policy = query.data;
  return <section className="project-privacy project-permissions" aria-labelledby={`${id}-title`}>
    <div className="project-privacy-heading"><div><p className="projects-eyebrow">EXECUTION CONTROLS</p>
      <h3 id={`${id}-title`}>Project permissions</h3>
      <p>Control workspace changes and terminal access for this project.</p></div></div>
    {query.isLoading && <p role="status">Loading project permissions…</p>}
    {query.isError && <div role="alert">Could not load project permissions. <Button variant="outline" onClick={() => void query.refetch()}>Try again</Button></div>}
    {policy && <div className="project-privacy-options">
      <label htmlFor={`${id}-writes`}>Workspace changes</label>
      <select id={`${id}-writes`} value={policy.workspaceWrites} disabled={saving || query.isError} onChange={event => {
        const workspaceWrites = event.target.value;
        if (workspaceWrites === 'approval-required' || workspaceWrites === 'disabled') void save({ workspaceWrites, terminal: policy.terminal });
      }}>
        <option value="approval-required">Require approval</option><option value="disabled">Disabled</option>
      </select>
      <label htmlFor={`${id}-terminal`}>Terminal access</label>
      <select id={`${id}-terminal`} value={policy.terminal} disabled={saving || query.isError} onChange={event => {
        const terminal = event.target.value;
        if (terminal === 'enabled' || terminal === 'disabled') void save({ workspaceWrites: policy.workspaceWrites, terminal });
      }}>
        <option value="enabled">Enabled with existing approval controls</option><option value="disabled">Disabled</option>
      </select>
      <p>Workspace changes always require approval. Disabling a permission blocks the corresponding new operations.</p>
    </div>}
    {saving && <p role="status">Saving project permissions…</p>}
    {notice && <p role={failed ? 'alert' : 'status'}>{notice}</p>}
  </section>;
}
