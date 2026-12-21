import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, type createApi, type PersonalAgentEventTrigger } from '../api';
import { queryKeys } from '../query';
import { Button } from './button';

export function PersonalAgentTriggerNotifications({ client, trigger }: {
  client: ReturnType<typeof createApi> | null; trigger: PersonalAgentEventTrigger;
}) {
  const cache = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [enabled, setEnabled] = useState(trigger.notificationsEnabled);
  const [quiet, setQuiet] = useState(false);
  const [start, setStart] = useState('22:00'), [end, setEnd] = useState('07:00'), [zone, setZone] = useState('UTC');
  const [notice, setNotice] = useState('');
  const save = useMutation({ mutationFn: () => {
    if (!client) throw new Error('ECHA_CLIENT_NOT_READY');
    return client.updatePersonalAgentTriggerNotifications(trigger.projectId, trigger.agentId, trigger.id,
      { notificationsEnabled: enabled, quietHours: quiet ? { start, end, timeZone: zone.trim() } : null });
  }, onSuccess: ({ trigger: updated }) => {
    cache.setQueryData<PersonalAgentEventTrigger[]>(queryKeys.personalAgentEventTriggers(trigger.projectId, trigger.agentId),
      current => (current ?? []).map(item => item.id === updated.id ? updated : item));
    void cache.invalidateQueries({ queryKey: ['personal-agent-trigger-fires', trigger.projectId, trigger.agentId, trigger.id] });
    setEditing(false); setNotice('Notification settings saved. Previously suppressed notifications will not be replayed.');
  } });
  function begin() {
    setEnabled(trigger.notificationsEnabled); setQuiet(!!trigger.quietHours);
    setStart(trigger.quietHours?.start ?? '22:00'); setEnd(trigger.quietHours?.end ?? '07:00');
    setZone(trigger.quietHours?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC');
    setNotice(''); save.reset(); setEditing(true);
  }
  return <div>
    {!editing ? <Button type="button" size="sm" variant="outline" disabled={!client || trigger.state !== 'enabled'} onClick={begin}>Edit notification settings</Button> :
      <form onSubmit={event => { event.preventDefault(); if (!save.isPending && (!quiet || (start && end && start !== end && zone.trim()))) save.mutate(); }}>
        <fieldset disabled={save.isPending}>
          <legend>Trigger notifications</legend>
          <label><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} /> Show in-app notifications</label>
          <label><input type="checkbox" checked={quiet} onChange={event => setQuiet(event.target.checked)} /> Respect quiet hours</label>
          {quiet && <><label>Quiet hours begin <input type="time" required value={start} onChange={event => setStart(event.target.value)} /></label>
            <label>Quiet hours end <input type="time" required value={end} onChange={event => setEnd(event.target.value)} /></label>
            <label>IANA time zone <input required maxLength={128} value={zone} onChange={event => setZone(event.target.value)} /></label>
            {start === end && <p role="status">Choose different start and end times.</p>}</>}
          <Button type="submit" size="sm" disabled={!client || (quiet && (!start || !end || start === end || !zone.trim()))}>{save.isPending ? 'Saving…' : 'Save settings'}</Button>{' '}
          <Button type="button" size="sm" variant="outline" onClick={() => { setEditing(false); save.reset(); }}>Cancel</Button>
        </fieldset>
        {save.isError && <p role="alert">{save.error instanceof ApiError && save.error.status === 400 ? 'Check the quiet hours and IANA time zone.' :
          save.error instanceof ApiError && save.error.status === 409 ? 'This trigger is disabled. Refresh the list.' : 'Could not confirm settings. Refresh before retrying.'}</p>}
      </form>}
    {notice && <p role="status">{notice}</p>}
  </div>;
}
