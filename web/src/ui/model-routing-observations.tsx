import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { createApi } from '../api';
import { Button } from './button';

export function ModelRoutingObservations({ client, privacy }: { client: ReturnType<typeof createApi> | null;
  privacy: 'local-only' | 'cloud-assisted' }) {
  const [requested, setRequested] = useState(false);
  const query = useQuery({ queryKey: ['model-routing-observations', privacy], enabled: Boolean(client && requested),
    queryFn: ({ signal }) => {
      if (!client) throw new Error('ECHA_CLIENT_NOT_READY');
      return client.modelRoutingObservations(privacy, signal);
    }, staleTime: 0 });
  return <details className="model-catalog-details">
    <summary>Recent model routing measurements</summary>
    <p className="help-text">Process-local averages include explicitly selected routes and expire after 15 minutes. Streaming measures time to the first response byte. Automatic routing compares equally eligible routes after three observations.</p>
    <Button variant="outline" disabled={!client || query.isFetching} onClick={() => {
      if (requested) void query.refetch(); else setRequested(true);
    }}>{requested ? 'Refresh measurements' : 'Load measurements'}</Button>
    {requested && query.isFetching && <p role="status">Loading routing measurements…</p>}
    {requested && query.isError && <p role="alert">Could not load routing measurements. Try refreshing.</p>}
    {requested && query.data && <div role="status">{query.data.observations.length ? <ul aria-label="Routing measurements">
      {query.data.observations.map(item => <li key={JSON.stringify([item.providerId, item.modelId, item.workload])}>
        <strong>{item.modelId} · {item.providerId}</strong> · {item.workload} · {item.count} attempts · {item.elapsedMs} ms average · {(item.failureRate * 100).toFixed(1)}% weighted failures
      </li>)}</ul> : <p>No recent measurements in this privacy scope.</p>}</div>}
  </details>;
}
