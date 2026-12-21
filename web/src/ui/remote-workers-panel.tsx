import { useEffect, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, type createApi, type RemoteCapability, type RemoteJobReview, type RemoteJobState } from '../api';
import { createRemoteEnqueueAttempts } from '../remote/enqueue-attempt';

export function remoteReviewDescription(review: RemoteJobReview): string {
  return review.decision === 'retry' && review.retryJobId
    ? `Retry approved. New job: ${review.retryJobId}.`
    : review.decision === 'cancel' ? 'Cancelled after review. No retry was queued.' : 'Review recorded.';
}

export function remoteWorkerActionError(error: unknown): string {
  if (error instanceof ApiError && error.status === 403) return 'Project privacy does not allow remote execution. Review project privacy settings.';
  if (error instanceof ApiError && error.status === 409) return 'The job changed or already has a different review decision. Refresh the job list.';
  return 'The request could not be confirmed. Refresh the status before trying again.';
}

export function RemoteWorkersPanel({ client, projectId }: { client: ReturnType<typeof createApi>; projectId: string }) {
  const cache = useQueryClient(), queryKey = ['remote-workers', projectId];
  const query = useQuery({ queryKey, queryFn: ({ signal }) => client.remoteWorkers(projectId, signal) });
  const [jobState, setJobState] = useState<RemoteJobState>('review');
  const jobs = useInfiniteQuery({
    queryKey: [...queryKey, 'jobs', jobState],
    queryFn: ({ signal, pageParam }) => client.remoteJobs(projectId, jobState, 50, pageParam ?? undefined, signal),
    initialPageParam: null as string | null,
    getNextPageParam: page => page.nextBefore ?? undefined,
    retry: (count, error) => !(error instanceof ApiError && error.status === 400) && count < 2
  });
  const privacy = useQuery({ queryKey: ['projects', projectId, 'privacy'], queryFn: ({ signal }) => client.projectPrivacy(projectId, signal) });
  const cloudAllowed = !privacy.isError && privacy.data?.privacy === 'cloud-assisted';
  const [name, setName] = useState(''), [input, setInput] = useState('');
  const [capacity, setCapacity] = useState(20000);
  const [workerCapability, setWorkerCapability] = useState<RemoteCapability>('text-summary');
  const [jobCapability, setJobCapability] = useState<RemoteCapability>('text-summary');
  const [credential, setCredential] = useState<string | null>(null), [notice, setNotice] = useState('');
  const [review, setReview] = useState<{ id: string; decision: 'retry' | 'cancel' } | null>(null);
  const [forgetId, setForgetId] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const [enqueueAttempts] = useState(() => {
    let storage: Storage | undefined;
    try { storage = window.sessionStorage; } catch { /* Storage can be disabled. */ }
    return createRemoteEnqueueAttempts(storage);
  });
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const refresh = () => { if (alive.current) {
    void cache.invalidateQueries({ queryKey, exact: true });
    void cache.resetQueries({ queryKey: [...queryKey, 'jobs'] });
  } };
  const register = useMutation({ mutationFn: () => client.registerRemoteWorker(projectId, name.trim(), 3600, capacity, workerCapability),
    onSuccess: result => { if (!alive.current) return; setCredential(result.token); setName(''); setNotice('Worker registered for one hour. Save the credential now.'); refresh(); },
    onError: () => { if (alive.current) setNotice('Worker registration failed.'); } });
  const enqueue = useMutation({ mutationFn: async () => {
    const text = input.trim();
    return client.enqueueRemoteJob(projectId, text, await enqueueAttempts.keyFor(projectId, JSON.stringify([jobCapability, text])), jobCapability);
  },
  onSuccess: () => { enqueueAttempts.confirmed(projectId); if (!alive.current) return; setInput(''); setJobState('queued'); setNotice('Remote job queued.'); refresh(); },
    onError: () => { if (alive.current) { setNotice('Queueing could not be confirmed. Retry the unchanged text to recover the same job.'); refresh(); } } });
  const action = useMutation({ mutationFn: async ({ id, kind }: { id: string; kind: 'revoke' | 'cancel' | 'retry' | 'cancel-reviewed' | 'forget' }) => {
    if (kind === 'revoke') { await client.revokeRemoteWorker(projectId, id); return 'Worker revoked.'; }
    if (kind === 'forget') { await client.forgetRemoteJob(projectId, id); return 'Remote job text forgotten. Related retry jobs remain separate.'; }
    if (kind === 'cancel') { const receipt = await client.cancelRemoteJob(projectId, id); return { state: receipt.state, message: receipt.state === 'review'
      ? 'Cancellation recorded. Previously leased work requires review.' : 'Queued job cancelled.' }; }
    if (kind === 'cancel-reviewed') return { state: 'cancelled' as const, message: remoteReviewDescription(await client.cancelReviewedRemoteJob(projectId, id)) };
    const result = await client.retryReviewedRemoteJob(projectId, id);
    return { state: 'cancelled' as const, message: remoteReviewDescription(result.review) };
  },
    onMutate: () => { setActionError(''); setNotice(''); },
    onSuccess: result => { if (alive.current) { setNotice(typeof result === 'string' ? result : result.message);
      if (typeof result !== 'string') setJobState(result.state);
      setReview(null); setForgetId(null); refresh(); } },
    onError: problem => { if (alive.current) { setActionError(remoteWorkerActionError(problem)); setReview(null); setForgetId(null); refresh(); } } });
  return <section className="developer-integrated-panel" aria-labelledby="remote-workers-title">
    <p className="developer-eyebrow">REMOTE EXECUTION</p><h2 id="remote-workers-title">Remote workers</h2>
    <p>Workers can process explicitly queued text summaries. They cannot access project files or tools. Use an HTTPS endpoint for a remote host.</p>
    {privacy.isError && <p role="alert">Could not check project privacy. <button type="button" onClick={() => void privacy.refetch()}>Retry privacy check</button></p>}
    {!privacy.isLoading && !privacy.isError && !cloudAllowed && <p role="status">Remote execution requires cloud-assisted project privacy.</p>}
    <form className="inline-form" onSubmit={event => { event.preventDefault(); if (name.trim()) register.mutate(); }}>
      <label htmlFor="remote-worker-name">Worker name</label>
      <input id="remote-worker-name" value={name} maxLength={80} onChange={event => setName(event.target.value)} />
      <label htmlFor="remote-worker-capability">Worker capability</label>
      <select id="remote-worker-capability" value={workerCapability} onChange={event => setWorkerCapability(event.target.value as RemoteCapability)}>
        <option value="text-summary">Text summary</option><option value="numeric-stats">Numeric statistics</option>
      </select>
      <label htmlFor="remote-worker-capacity">Maximum input characters</label>
      <input id="remote-worker-capacity" type="number" min={1} max={20000} value={capacity} onChange={event => setCapacity(Number(event.target.value))} />
      <button disabled={!cloudAllowed || !name.trim() || !Number.isInteger(capacity) || capacity < 1 || capacity > 20000 || register.isPending}>Register worker</button>
    </form>
    {credential && <div role="status"><p>Copy this one-hour credential to the worker’s secure environment as ECHA_WORKER_TOKEN. It will be shown only here.</p>
      <input aria-label="One-time worker credential" type="password" readOnly value={credential} onFocus={event => event.currentTarget.select()} />
      <button type="button" onClick={() => setCredential(null)}>Hide credential</button></div>}
    <form className="inline-form" onSubmit={event => { event.preventDefault(); if (input.trim()) enqueue.mutate(); }}>
      <label htmlFor="remote-job-capability">Job capability</label>
      <select id="remote-job-capability" value={jobCapability} onChange={event => setJobCapability(event.target.value as RemoteCapability)}>
        <option value="text-summary">Text summary</option><option value="numeric-stats">Numeric statistics</option>
      </select>
      <label htmlFor="remote-job-input">{jobCapability === 'numeric-stats' ? 'Numbers as a JSON array' : 'Text to summarize remotely'}</label>
      <textarea id="remote-job-input" value={input} maxLength={20000} disabled={enqueue.isPending} onChange={event => setInput(event.target.value)} />
      <button disabled={!cloudAllowed || !input.trim() || enqueue.isPending}>{jobCapability === 'numeric-stats' ? 'Queue numeric statistics' : 'Queue remote summary'}</button>
    </form>
    <p role="status" aria-live="polite">{notice}</p>
    {actionError && <p role="alert">{actionError}</p>}
    <button type="button" onClick={refresh} disabled={query.isFetching || jobs.isFetching}>Refresh workers and jobs</button>
    {query.isLoading && <p>Loading workers…</p>}
    {query.isError && <p role="alert">Worker status could not be loaded.</p>}
    <h3>Registered workers</h3>
    {query.data?.workers.length === 0 && <p>No workers registered.</p>}
    <ul>{query.data?.workers.map(worker => <li key={worker.id}><strong>{worker.name}</strong> · {worker.capability} · up to {worker.capacity} characters · {worker.revokedAt ? 'Revoked' : 'Expires ' + new Date(worker.expiresAt).toLocaleString()}
      {!worker.revokedAt && <button type="button" disabled={action.isPending} onClick={() => action.mutate({ id: worker.id, kind: 'revoke' })}>Revoke</button>}</li>)}</ul>
    <h3>Remote jobs</h3>
    <label htmlFor="remote-job-state">Job status</label>{' '}
    <select id="remote-job-state" value={jobState} onChange={event => { setReview(null); setForgetId(null); setJobState(event.target.value as typeof jobState); }}>
      <option value="review">Needs review</option><option value="queued">Queued</option><option value="leased">Leased</option>
      <option value="completed">Completed</option><option value="cancelled">Cancelled</option>
    </select>
    {jobs.isLoading && <p role="status">Loading remote jobs…</p>}
    {jobs.isError && <p role="alert">Remote jobs could not be loaded or the list changed. <button type="button" onClick={() => void cache.resetQueries({ queryKey: [...queryKey, 'jobs', jobState], exact: true })}>Refresh job list</button></p>}
    {jobs.data && jobs.data.pages.every(page => page.jobs.length === 0) && <p>No jobs with this status.</p>}
    <ul>{jobs.data?.pages.flatMap(page => page.jobs).map(job => <li key={job.id}><strong>{job.state}</strong> · {job.capability} · {job.id} · {job.requiredCapacity} characters{job.result && <p>{job.result}</p>}
      {job.review && <p>{remoteReviewDescription(job.review)}</p>}
      {['completed', 'cancelled'].includes(job.state) && (job.forgotten ? <p>Job text forgotten.</p> : forgetId === job.id ?
        <div role="group" aria-label="Confirm forgetting remote job"><p>Remove this job’s input and result? Related retry jobs remain separate.</p>
          <button type="button" disabled={action.isPending} onClick={() => action.mutate({ id: job.id, kind: 'forget' })}>Confirm forget</button>{' '}
          <button type="button" disabled={action.isPending} onClick={() => setForgetId(null)}>Back</button></div> :
        <button type="button" disabled={action.isPending} onClick={() => setForgetId(job.id)}>Forget job text</button>)}
      {job.state === 'review' && <><p>The previous lease ended without a confirmed result. The worker may have processed the text. Review the input before deciding.</p><pre className="patch-preview">{job.input}</pre>
        {review?.id === job.id ? <div role="group" aria-label="Confirm recovery decision">
          <p>{review.decision === 'retry' ? 'Queue a new job with the same text?' : 'Cancel this uncertain job without retrying?'}</p>
          <button type="button" disabled={action.isPending || (review.decision === 'retry' && !cloudAllowed)}
            onClick={() => action.mutate({ id: job.id, kind: review.decision === 'retry' ? 'retry' : 'cancel-reviewed' })}>Confirm {review.decision}</button>
          <button type="button" disabled={action.isPending} onClick={() => setReview(null)}>Back</button>
        </div> : <>
          <button type="button" disabled={action.isPending || !cloudAllowed} onClick={() => setReview({ id: job.id, decision: 'retry' })}>Retry reviewed job</button>
          <button type="button" disabled={action.isPending} onClick={() => setReview({ id: job.id, decision: 'cancel' })}>Cancel reviewed job</button>
        </>}</>}
      {['queued', 'leased'].includes(job.state) && <button type="button" disabled={action.isPending} onClick={() => action.mutate({ id: job.id, kind: 'cancel' })}>Cancel</button>}</li>)}</ul>
    {jobs.hasNextPage && <button type="button" disabled={jobs.isFetchingNextPage} onClick={() => void jobs.fetchNextPage()}>
      {jobs.isFetchingNextPage ? 'Loading more jobs…' : 'Load older jobs'}</button>}
  </section>;
}
