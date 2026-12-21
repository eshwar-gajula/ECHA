import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { createApi, PluginConfiguration } from '../api';

export function PluginSettings({ client, projectId, pluginId, disabled }: {
  client: ReturnType<typeof createApi>;
  projectId: string;
  pluginId: string;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const queryKey = ['project-plugin-settings', projectId, pluginId];
  const settings = useQuery({
    queryKey, enabled: open, staleTime: 0,
    queryFn: ({ signal }) => client.pluginSettings(projectId, pluginId, signal)
  });
  const save = useMutation({
    mutationFn: (values: PluginConfiguration) => client.savePluginSettings(projectId, pluginId, values),
    onSuccess: result => queryClient.setQueryData(queryKey, result)
  });

  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Plugin settings</summary>
    {open && settings.isPending && <p role="status">Loading settings…</p>}
    {open && settings.isError && <p role="alert">Could not load settings. <button type="button" onClick={() => void settings.refetch()}>Retry</button></p>}
    {open && settings.data?.configurationSchema.length === 0 && <p>This plugin has no settings.</p>}
    {open && settings.data && settings.data.configurationSchema.length > 0 && <form onSubmit={event => {
      event.preventDefault();
      if (disabled || save.isPending) return;
      const form = new FormData(event.currentTarget);
      const configuration = Object.fromEntries(settings.data.configurationSchema.map(field => {
        const value = form.get(field.key);
        return [field.key, field.type === 'boolean' ? value === 'on' : field.type === 'integer' ? Number(value) : String(value ?? '')];
      }));
      save.mutate(configuration);
    }}>
      <fieldset disabled={disabled || save.isPending}>
        <legend>Project configuration</legend>
        {settings.data.configurationSchema.map(field => {
          const value = settings.data.configuration[field.key] ?? field.defaultValue;
          return <label key={field.key} style={{ display: 'block' }}>
            <span>{field.description}</span>{' '}
            {field.type === 'boolean' ? <input name={field.key} type="checkbox" defaultChecked={value === true} /> :
              field.type === 'integer' ? <input name={field.key} type="number" required step={1} min={field.minimum} max={field.maximum} defaultValue={String(value)} /> :
                <input name={field.key} type="text" maxLength={field.maxLength} defaultValue={String(value)} />}
          </label>;
        })}
        <button className="text-button" type="submit">{save.isPending ? 'Saving…' : 'Save settings'}</button>
      </fieldset>
      {save.isSuccess && <p role="status">Settings saved.</p>}
      {save.isError && <p role="alert">Could not save settings. Check the values and retry.</p>}
    </form>}
  </details>;
}
