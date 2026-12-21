import { useEffect, useRef, useState } from 'react';
import type { createApi, McpContentCatalog } from '../api';
import { Button } from './button';

type Props = {
  projectId: string;
  client: ReturnType<typeof createApi>;
  resources: McpContentCatalog['resources'];
  onRead: (uri: string, name: string) => void;
  busy: boolean;
};

/** Watching is explicit and scoped to this panel. Updates never execute content. */
export function McpResourceSubscription({ projectId, client, resources, onRead, busy }: Props) {
  const [uri, setUri] = useState('');
  const [state, setState] = useState<'idle' | 'starting' | 'watching' | 'closed' | 'error'>('idle');
  const [updates, setUpdates] = useState(0);
  const active = useRef<{ controller: AbortController; id?: string } | null>(null);
  const stop = () => {
    const session = active.current;
    active.current = null;
    if (!session) return;
    session.controller.abort();
    if (session.id) void client.unsubscribeMcpResource(projectId, session.id).catch(() => {});
  };
  useEffect(() => () => stop(), [client, projectId]);
  async function start() {
    if (!uri || active.current) return;
    const session: { controller: AbortController; id?: string } = { controller: new AbortController() };
    active.current = session; setState('starting'); setUpdates(0);
    try {
      const id = await client.subscribeMcpResource(projectId, uri);
      session.id = id;
      if (active.current !== session) { await client.unsubscribeMcpResource(projectId, id).catch(() => {}); return; }
      await client.watchMcpResource(projectId, id, () => {
        if (active.current === session) setUpdates(count => Math.min(count + 1, 9999));
      }, session.controller.signal, () => { if (active.current === session) setState('watching'); });
      if (active.current === session) { stop(); setState('closed'); }
    } catch {
      if (active.current === session) { stop(); setState(session.id ? 'closed' : 'error'); }
    }
  }
  const selected = resources.find(resource => resource.uri === uri);
  if (!resources.length) return null;
  return <section aria-labelledby="mcp-watch-title">
    <h4 id="mcp-watch-title">Watch a resource</h4>
    <p>Receive change notifications for up to five minutes. Read the resource again to inspect its latest content.</p>
    <label htmlFor="mcp-watch-resource">Resource to watch</label>
    <select id="mcp-watch-resource" value={uri} disabled={state === 'starting' || state === 'watching'}
      onChange={event => { setUri(event.target.value); setUpdates(0); setState('idle'); }}>
      <option value="">Select a resource</option>
      {resources.map(resource => <option key={resource.uri} value={resource.uri}>{resource.name}</option>)}
    </select>
    <div className="memory-search-row">
      {state === 'starting' || state === 'watching'
        ? <Button variant="outline" onClick={() => { stop(); setState('idle'); }}>Stop watching</Button>
        : <Button variant="outline" disabled={!selected || busy} onClick={() => void start()}>Watch resource</Button>}
      {selected && updates > 0 && <Button variant="outline" disabled={busy} onClick={() => onRead(selected.uri, selected.name)}>Read latest {selected.name}</Button>}
    </div>
    <p role="status" aria-live="polite">
      {state === 'starting' ? 'Starting resource watch…' : state === 'watching' ? 'Watching resource.' :
        state === 'closed' ? 'Resource watch ended. Start it again to continue.' :
        state === 'error' ? 'This resource could not be watched. Check server support and project access.' : 'Resource watch stopped.'}
      {updates > 0 ? ` Updates received ${updates}.` : ''}
    </p>
  </section>;
}
