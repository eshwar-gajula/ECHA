import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ApiError, type createApi } from '../api';
import { followUpReasonMessage } from '../project-task-follow-up';

export function DeveloperFollowUp({ client, projectId, taskId, onSubmit }: {
  client: ReturnType<typeof createApi>; projectId: string; taskId: string;
  onSubmit: (instruction: string, key: string) => Promise<void>;
}) {
  const eligibility = useQuery({ queryKey: ['task-follow-up-eligibility', projectId, taskId],
    queryFn: ({ signal }) => client.taskFollowUpEligibility(projectId, taskId, signal),
    staleTime: 0, gcTime: 0, retry: false });
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const key = useRef(crypto.randomUUID());
  if (eligibility.isPending) return <p role="status">Checking follow-up eligibility…</p>;
  if (eligibility.isError) return <section className="inline-form" aria-label="Follow-up eligibility">
    <p role="alert">Could not verify whether a follow-up is available.</p>
    {error && <p role="alert">{error}</p>}
    <button type="button" disabled={eligibility.isFetching} onClick={() => void eligibility.refetch()}>Retry eligibility check</button>
  </section>;
  if (!eligibility.data.eligible) return <section className="inline-form" aria-label="Follow-up eligibility">
    <p role="status">{followUpReasonMessage[eligibility.data.reason]}</p>
    {error && <p role="alert">{error}</p>}
    <button type="button" disabled={eligibility.isFetching} onClick={() => void eligibility.refetch()}>Check eligibility again</button>
  </section>;
  return <form className="inline-form" aria-label="Task follow-up" onSubmit={async event => {
    event.preventDefault();
    if (!instruction.trim() || busy || eligibility.isFetching || eligibility.isError || !eligibility.data?.eligible) return;
    setBusy(true); setError('');
    try { await onSubmit(instruction.trim(), key.current); setInstruction(''); key.current = crypto.randomUUID(); }
    catch (problem) {
      setError(problem instanceof ApiError && problem.code === 'TASK_FOLLOW_UP_UNRESOLVED_EFFECTS'
        ? followUpReasonMessage['unresolved-effects']
        : problem instanceof ApiError && problem.code === 'TASK_FOLLOW_UP_UNRESOLVED_PATCHES'
          ? followUpReasonMessage['unresolved-patches']
          : problem instanceof ApiError && problem.code === 'TASK_FOLLOW_UP_UNAVAILABLE'
            ? 'This task no longer allows a follow-up. Eligibility has been refreshed.'
            : 'The follow-up could not be queued. Try again.');
      void eligibility.refetch();
    }
    finally { setBusy(false); }
  }}>
    <label htmlFor="developer-follow-up-instruction">Follow-up instructions</label>
    <textarea id="developer-follow-up-instruction" rows={3} maxLength={4000} value={instruction} onChange={event => {
      setInstruction(event.target.value); key.current = crypto.randomUUID();
    }} placeholder="Describe the next change or investigation" />
    <p className="help-text">Creates a new queued task. Parent history is available to local-only runs. Cloud-assisted runs receive the new instructions alone. Review and run it when ready.</p>
    <button type="submit" disabled={busy || eligibility.isFetching || !instruction.trim()}>{busy ? 'Queuing…' : 'Queue follow-up'}</button>
    {error && <p role="alert">{error}</p>}
  </form>;
}
