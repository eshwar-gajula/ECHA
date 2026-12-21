import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { createApi, EffectDisposition } from '../api';

const dispositionLabels: Record<EffectDisposition, string> = {
  observed: 'Effect observed',
  'not-observed': 'Effect not observed',
  inconclusive: 'Inconclusive'
};

export function TaskEffects({ client, projectId, taskId }: {
  client: ReturnType<typeof createApi>; projectId: string; taskId: string;
}) {
  return <ScopedTaskEffects key={JSON.stringify([projectId, taskId])} client={client} projectId={projectId} taskId={taskId} />;
}

type Effect = Awaited<ReturnType<ReturnType<typeof createApi>['unresolvedTaskEffects']>>['effects'][number];

export function EffectReview({ client, projectId, taskId, effect }: {
  client: ReturnType<typeof createApi>; projectId: string; taskId: string; effect: Effect;
}) {
  const queryClient = useQueryClient();
  const review = useMutation({
    mutationFn: (disposition: EffectDisposition) => client.reviewTaskEffect(projectId, taskId, effect.id, disposition),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['unresolved-task-effects', projectId, taskId] })
  });
  return <form aria-label={`Review ${effect.toolId}, effect ${effect.id}`} onSubmit={event => {
    event.preventDefault();
    if (review.isPending) return;
    const value = new FormData(event.currentTarget).get('disposition');
    if (value === 'observed' || value === 'not-observed' || value === 'inconclusive') review.mutate(value);
  }}>
    <p>Recorded finding: {effect.disposition ? dispositionLabels[effect.disposition] : 'Awaiting review'}</p>
    <label>Review finding for {effect.toolId} ({effect.id.slice(0, 8)}){' '}
      <select name="disposition" required defaultValue="" disabled={review.isPending}>
        <option value="" disabled>Select a finding</option>
        {Object.entries(dispositionLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>{' '}
    <button type="submit" disabled={review.isPending}>{review.isPending ? 'Recording…' : 'Record review'}</button>
    {review.isSuccess && <p role="status">Finding recorded for this effect.</p>}
    {review.isError && <p role="alert">Could not record this effect’s finding. Try again.</p>}
  </form>;
}

function ScopedTaskEffects({ client, projectId, taskId }: {
  client: ReturnType<typeof createApi>; projectId: string; taskId: string;
}) {
  const [open, setOpen] = useState(false);
  const queryKey = ['unresolved-task-effects', projectId, taskId];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => client.unresolvedTaskEffects(projectId, taskId, signal),
    enabled: open,
    refetchInterval: open ? 5000 : false
  });
  return <details className="task-effects" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Unresolved tool effects</summary>
    {open && <p>Check the destination independently before recording a finding. A recorded finding leaves the effect uncertain and does not retry it or unblock a follow-up.</p>}
    {open && query.isPending && <p role="status">Loading tool effects…</p>}
    {open && query.isError && <p role="alert">Could not load tool effects. <button type="button" onClick={() => void query.refetch()}>Retry</button></p>}
    {open && query.data && !query.isError && <>
      {query.data.effects.length === 0 ? <p>No unresolved tool effects.</p> : <ul>
        {query.data.effects.map(effect => <li key={effect.id}>
          <code>{effect.toolId}</code>{' · '}{effect.state}{' · '}
          <span>Outbox: {effect.deliveryState ?? 'not used'} · {effect.deliveryAttempts} dispatch attempt{effect.deliveryAttempts === 1 ? '' : 's'} · </span>
          <time dateTime={effect.updatedAt}>{new Date(effect.updatedAt).toLocaleString()}</time>
          {effect.state === 'uncertain' && <EffectReview client={client} projectId={projectId} taskId={taskId} effect={effect} />}
        </li>)}
      </ul>}
      {query.data.truncated && <p>Showing the 100 most recent unresolved effects.</p>}
    </>}
  </details>;
}
