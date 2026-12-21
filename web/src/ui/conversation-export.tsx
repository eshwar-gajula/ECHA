import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import type { Conversation, createApi } from '../api';
import { exportConversation } from '../conversation-export';

export function ConversationExport({ client, conversation }: {
  client: ReturnType<typeof createApi>; conversation: Conversation;
}) {
  const request = useRef<AbortController | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => () => { request.current?.abort(); request.current = null; }, [conversation.id]);
  async function download() {
    if (request.current || conversation.isTemporary || conversation.deletedAt) return;
    const controller = new AbortController(); request.current = controller;
    setBusy(true); setStatus('');
    try {
      const result = await exportConversation((project, id, before, signal) => client.messages(project, id, before, signal),
        conversation, controller.signal);
      controller.signal.throwIfAborted();
      const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url; link.download = `echa-conversation-${conversation.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`;
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus('Conversation export prepared. The file may contain sensitive information.');
    } catch (error) {
      if (!controller.signal.aborted) setStatus(error instanceof Error && error.message === 'CONVERSATION_EXPORT_LIMIT'
        ? 'This conversation exceeds the export size limit. Use project data export for a broader export.'
        : 'Could not export the complete conversation. Try again.');
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  }
  return <div className="conversation-export">
    {busy ? <button className="secondary-button" type="button" onClick={() => {
      request.current?.abort(); request.current = null; setBusy(false); setStatus('Conversation export cancelled.');
    }}>Cancel export</button> : <button className="secondary-button" type="button" disabled={conversation.isTemporary || !!conversation.deletedAt}
      onClick={() => void download()}><Download aria-hidden="true" />Export chat</button>}
    {status && <span role="status">{status}</span>}
  </div>;
}
