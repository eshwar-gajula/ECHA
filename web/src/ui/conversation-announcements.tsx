import { useEffect, useRef, useState } from 'react';
import type { Message } from '../api';

/** Ignore initial loads, history pagination and search jumps when announcing new turns. */
export function appendedMessage(previousId: string | null, messages: readonly Message[]): Message | null {
  if (!previousId || !messages.some(message => message.id === previousId)) return null;
  const last = messages.at(-1);
  return last && last.id !== previousId ? last : null;
}

type AnnouncementPosition = { scope: string | null; id: string | null; viewingHistory: boolean };
export function conversationAnnouncement(prior: AnnouncementPosition, next: AnnouncementPosition, messages: readonly Message[]): Message | null {
  if (prior.scope !== next.scope || prior.viewingHistory || next.viewingHistory) return null;
  return appendedMessage(prior.id, messages);
}

export function ConversationAnnouncements({ scope, messages, viewingHistory = false }: { scope: string | null; messages: readonly Message[]; viewingHistory?: boolean }) {
  const previous = useRef<AnnouncementPosition>({ scope: null, id: null, viewingHistory: false });
  const [announcement, setAnnouncement] = useState<{ id: string; text: string } | null>(null);
  useEffect(() => {
    const last = messages.at(-1);
    const prior = previous.current;
    const next = { scope, id: last?.id ?? null, viewingHistory };
    previous.current = next;
    if (prior.scope !== scope || viewingHistory || prior.viewingHistory) { setAnnouncement(null); return; }
    const added = conversationAnnouncement(prior, next, messages);
    if (added) setAnnouncement({ id: added.id, text: `${added.role === 'assistant' ? 'ECHA response' : added.role === 'user' ? 'Your message' : 'System message'} saved.` });
  }, [scope, messages, viewingHistory]);
  return <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement && <span key={announcement.id}>{announcement.text}</span>}</span>;
}
