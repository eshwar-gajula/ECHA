import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { ConversationView, createApi } from '../api';

export function ConversationSearch({ client, projectId, view, onOpen }: {
  client: ReturnType<typeof createApi>; projectId: string; view: ConversationView; onOpen: (conversationId: string, messageId: string) => void;
}) {
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const results = useQuery({
    queryKey: ['conversation-message-search', projectId, view, query],
    queryFn: ({ signal }) => client.searchConversationMessages(projectId, query, view, signal),
    enabled: query.length > 0,
    staleTime: 0
  });
  return <details>
    <summary>Search message history</summary>
    <form className="inline-form" onSubmit={event => {
      event.preventDefault();
      const value = draft.trim();
      if (value && value === query) void results.refetch();
      else setQuery(value);
    }}>
      <label htmlFor="conversation-message-query">Search messages in this project</label>
      <input id="conversation-message-query" maxLength={120} value={draft} onChange={event => setDraft(event.target.value)} required />
      <button className="text-button" type="submit">Search messages</button>
    </form>
    {query && <p className="help-text" role="status">
      {results.isFetching ? 'Searching messages…' : results.data ? `${results.data.matches.length} matches for “${query}”.` : ''}
    </p>}
    {query && results.isError && <p role="alert">Search failed. Submit the query again to retry.</p>}
    {query && results.data && !results.isError && <>
      <p className="help-text">{view === 'active' ? 'Search covers all active messages in this project.' : 'Search covers the most recent 2,000 messages in this view.'}</p>
      {results.data.truncated && <p className="help-text">Showing the 30 most recent matches.</p>}
      <ul aria-label="Message search matches">
        {results.data.matches.map(match => <li key={match.messageId}>
          <button className="text-button" type="button" onClick={() => onOpen(match.conversationId, match.messageId)}
            aria-label={`Open matching message in ${match.title}`}>{match.title}</button>
          <p className="help-text">{match.excerpt}</p>
        </li>)}
      </ul>
    </>}
  </details>;
}
