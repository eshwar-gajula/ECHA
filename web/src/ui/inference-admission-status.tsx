import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { createApi } from '../api';
import { Button } from './button';

/** Queue monitoring is explicitly enabled and never starts an inference request. */
export function InferenceAdmissionStatus({ client }: { client: ReturnType<typeof createApi> | null }) {
  const [watching, setWatching] = useState(false);
  const query = useQuery({ queryKey: ['system', 'inference-admission'], enabled: !!client && watching,
    queryFn: ({ signal }) => client!.inferenceAdmission(signal), refetchInterval: watching ? 3000 : false,
    staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false });
  return <section aria-labelledby="inference-admission-heading" className="inspector-section">
    <h4 id="inference-admission-heading">Inference queue</h4>
    <p className="help-text">Current service admission counts. Local and cloud queues have independent limits. No prompts or model names are collected here.</p>
    <Button variant="outline" disabled={!client} aria-pressed={watching} onClick={() => setWatching(value => !value)}>
      {watching ? 'Stop queue monitoring' : 'Monitor inference queues'}
    </Button>
    {watching && query.isPending && <p role="status">Reading queue counts…</p>}
    {watching && query.isError && <p role="alert">Queue counts are unavailable. <button type="button" onClick={() => void query.refetch()}>Retry queue counts</button></p>}
    {watching && query.data && !query.isError && <dl aria-label="Current inference admission counts">
      {(['local', 'cloud-gateway'] as const).map(key => <div key={key}>
        <dt>{key === 'local' ? 'Local inference' : 'Cloud gateway'}</dt>
        <dd>{query.data[key].active} active · {query.data[key].queued} queued · limit {query.data[key].limit}</dd>
      </div>)}
    </dl>}
  </section>;
}
