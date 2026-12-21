import { useEffect, useRef, useState } from 'react';
import { useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { ApiError, type createApi, type Model, type Privacy } from '../api';
import { modelSelectionKey, projectModelPreferenceQueryOptions, type ProjectModelPreference, type ProjectModelRoute } from '../project-model-preference';

type Props = {
  client: ReturnType<typeof createApi> | null;
  projectId: string | null;
  privacy: Privacy;
  query: UseQueryResult<ProjectModelPreference, Error>;
  selectedModel: Model | undefined;
  savedModelAvailable: boolean;
  manualSelection?: boolean;
  onClearManualSelection: () => void;
};

/** Mount with a project-specific key so pending UI state never crosses projects. */
export function ProjectModelPreferenceControl({ client, projectId, privacy, query, selectedModel, savedModelAvailable, manualSelection = false, onClearManualSelection }: Props) {
  const cache = useQueryClient();
  const mounted = useRef(true);
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const preference = query.data;
  const selectedRoute: ProjectModelRoute | null = selectedModel ? { providerId: selectedModel.providerId, model: selectedModel.id } : null;
  const alreadySaved = Boolean(selectedModel && preference?.route &&
    modelSelectionKey(selectedModel) === JSON.stringify([preference.route.providerId, preference.route.model]));

  async function save(route: ProjectModelRoute | null) {
    if (!client || !projectId || !preference || pending.current) return;
    const key = projectModelPreferenceQueryOptions(client, projectId).queryKey;
    pending.current = true;
    setSaving(true);
    setMessage('');
    try {
      await cache.cancelQueries({ queryKey: key, exact: true });
      const result = await client.updateProjectModelPreference(projectId, preference.revision, route, privacy);
      await cache.cancelQueries({ queryKey: key, exact: true });
      cache.setQueryData<ProjectModelPreference>(key, current => current && current.revision > result.revision ? current : result);
      if (mounted.current) {
        if (route === null) onClearManualSelection();
        setMessage(route ? 'Project model preference saved.' : 'Project model routing set to automatic.');
      }
    } catch (error) {
      // A failed response may follow a successful write. Reload before another attempt.
      await cache.invalidateQueries({ queryKey: key, exact: true });
      if (mounted.current) setMessage(error instanceof ApiError && error.status === 409
        ? 'The preference changed elsewhere. Review the refreshed value before saving again.'
        : error instanceof ApiError && error.status === 403
          ? 'This model is not permitted by the current privacy settings.'
          : error instanceof ApiError && error.status === 400
            ? 'This model is invalid or no longer available. Refresh the model catalog and try again.'
            : 'Could not confirm the preference was saved. Reload it before trying again.');
    } finally {
      pending.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  if (!projectId) return <p className="help-text">Select a project to save a model preference.</p>;
  if (!client) return <p className="help-text">Connect to ECHA to manage the project model preference.</p>;
  return <div className="project-model-preference" aria-label="Project model preference">
    {query.isLoading ? <p className="help-text" role="status">Loading project model preference…</p> : null}
    {query.isError && <p className="help-text" role="alert">Could not load the project model preference. <button type="button" className="text-button" onClick={() => void query.refetch()}>Retry</button></p>}
    {manualSelection && <div className="project-model-selection-status"><p className="help-text" role="status">This session is using a manual model selection.</p>
      <button className="text-button" type="button" disabled={saving} onClick={onClearManualSelection}>Return to project routing</button></div>}
    {preference && <>
      <p className="help-text">{preference.route ? savedModelAvailable ? 'This project has a saved model preference.' : 'The saved model is unavailable under the current catalog or privacy mode.' : 'This project uses automatic model selection.'} Privacy settings always apply.</p>
      <button className="text-button" type="button" disabled={saving || query.isError || !selectedRoute || alreadySaved} onClick={() => void save(selectedRoute)}>Save selected model for project</button>
      {preference.route && <button className="text-button" type="button" disabled={saving || query.isError} onClick={() => void save(null)}>Use automatic routing</button>}
    </>}
    {saving && <p className="help-text" role="status">Saving project model preference…</p>}
    {message && <p className="help-text" role="status" aria-live="polite">{message}</p>}
  </div>;
}
