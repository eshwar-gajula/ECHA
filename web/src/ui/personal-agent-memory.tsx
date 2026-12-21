import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, type createApi } from '../api';
import { Button } from './button';

export function PersonalAgentMemoryPanel({ client, projectId, agentId }: {
  client: ReturnType<typeof createApi> | null; projectId: string; agentId: string;
}) {
  const cache = useQueryClient(), key = ['personal-agent-memory', projectId, agentId];
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => client!.personalAgentMemory(projectId, agentId, signal),
    enabled: !!client, retry: false, gcTime: 0, refetchOnWindowFocus: true });
  const [content, setContent] = useState(''), [cloudAllowed, setCloudAllowed] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null), [notice, setNotice] = useState('');
  const add = useMutation({ mutationFn: () => {
    if (!client) throw new Error('ECHA_CLIENT_NOT_READY');
    return client.addPersonalAgentMemory(projectId, agentId, { content: content.trim(), cloudAllowed });
  }, onSuccess: () => { setContent(''); setCloudAllowed(false); setNotice('Memory saved.'); void cache.invalidateQueries({ queryKey: key }); } });
  const remove = useMutation({ mutationFn: (id: string) => {
    if (!client) throw new Error('ECHA_CLIENT_NOT_READY');
    return client.deletePersonalAgentMemory(projectId, agentId, id);
  }, onSuccess: () => { setDeleting(null); setNotice('Memory deleted.'); void cache.invalidateQueries({ queryKey: key }); } });
  return <section className="personal-agents-panel" aria-labelledby="personal-agent-memory-title">
    <div className="personal-agents-panel-heading"><div><p className="personal-agents-eyebrow">PRIVATE CONTEXT</p>
      <h2 id="personal-agent-memory-title">Agent memory</h2></div></div>
    <p>Save notes for this agent only. Up to eight recent notes are supplied as reference data to native task runs. Cloud use requires permission for each note and cloud-assisted project and agent settings.</p>
    <form className="personal-agent-task-form" onSubmit={event => { event.preventDefault(); if (content.trim() && !add.isPending) { setNotice(''); add.mutate(); } }}>
      <label htmlFor="personal-agent-memory-content">Memory note</label>
      <textarea id="personal-agent-memory-content" maxLength={2000} value={content} onChange={event => setContent(event.target.value)} required disabled={add.isPending} />
      <label className="personal-agent-task-background"><input type="checkbox" checked={cloudAllowed} onChange={event => setCloudAllowed(event.target.checked)} disabled={add.isPending} />
        <span>Allow this note to be sent to a cloud model when this agent uses cloud-assisted execution</span></label>
      <Button type="submit" disabled={!client || !content.trim() || add.isPending}>{add.isPending ? 'Saving…' : 'Save memory'}</Button>
    </form>
    {add.isError && <p role="alert">{add.error instanceof ApiError && add.error.status === 409 ? 'The agent has reached its memory limit.' :
      add.error instanceof ApiError && add.error.code === 'PERSONAL_AGENT_MEMORY_PRIVATE_CONTENT' ? 'Remove potential secrets before allowing cloud use.' : 'Could not save the memory. Refresh before retrying.'}</p>}
    {query.isLoading && <p role="status">Loading agent memory…</p>}
    {query.isError && <p role="alert">Could not load agent memory. <button type="button" onClick={() => void query.refetch()}>Retry</button></p>}
    {query.data?.memories.length === 0 && <p>No notes saved for this agent.</p>}
    <ul aria-label="Agent memory notes">{query.data?.memories.map(memory => <li key={memory.id}>
      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{memory.content}</p>
      <p>{memory.cloudAllowed ? 'Cloud use permitted' : 'Local only'}</p>
      {deleting === memory.id ? <><Button type="button" size="sm" disabled={remove.isPending} onClick={() => remove.mutate(memory.id)}>Confirm delete</Button>{' '}
        <Button type="button" size="sm" variant="outline" disabled={remove.isPending} onClick={() => { setDeleting(null); remove.reset(); }}>Cancel</Button></> :
        <Button type="button" size="sm" variant="outline" disabled={!client || remove.isPending} onClick={() => { setDeleting(memory.id); remove.reset(); setNotice(''); }}>Delete memory</Button>}
    </li>)}</ul>
    {remove.isError && <p role="alert">Could not confirm deletion. Refresh the memory list before retrying.</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
