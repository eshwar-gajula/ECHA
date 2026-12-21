import { useEffect, useRef, useState } from 'react';
import type { createApi, MemoryItem } from '../api';

export type MemorySource = { conversationId: string; messageId: string; view: 'active' | 'archived' };

export function MemorySourceLink({ client, item, onOpen }: {
  client: ReturnType<typeof createApi>; item: MemoryItem; onOpen: (source: MemorySource) => void;
}) {
  const request = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => request.current?.abort(), [item.projectId, item.id]);
  if (!item.sourceMessageId) return null;
  async function open() {
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    setLoading(true); setError('');
    try {
      const source = await client.memorySource(item.projectId, item.id, controller.signal);
      if (controller.signal.aborted) return;
      if (source.messageId !== item.sourceMessageId || !source.conversationId || !['active', 'archived'].includes(source.view)) throw new Error('Invalid source');
      onOpen(source);
    } catch {
      if (!controller.signal.aborted) setError('The source message is unavailable. It may have been removed or moved.');
    } finally { if (!controller.signal.aborted) setLoading(false); }
  }
  return <span><button type="button" disabled={loading} aria-label={`Open source message for memory: ${item.content.slice(0, 70)}`} onClick={() => void open()}>
    {loading ? 'Opening source…' : 'Open source message'}</button>{error && <span role="alert"> {error}</span>}</span>;
}
