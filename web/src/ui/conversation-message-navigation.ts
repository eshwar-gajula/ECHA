import type { Message } from '../api';

export const MAX_MESSAGE_NAVIGATION_PAGES = 40;
export type MessagePage = { messages: Message[]; nextBefore: string | null };
type LoadPage = (projectId: string, conversationId: string, before: string | undefined, signal: AbortSignal) => Promise<MessagePage>;
export type MessageNavigationResult = { found: true; page: MessagePage; pages: number } |
  { found: false; reason: 'not-found' | 'limit' | 'invalid-page'; pages: number };

/** Fetch only on an explicit search selection. The server's search covers at most 2,000 recent messages. */
export async function loadConversationThroughMessage(load: LoadPage, projectId: string, conversationId: string,
  messageId: string, signal: AbortSignal): Promise<MessageNavigationResult> {
  const messages = new Map<string, Message>();
  const cursors = new Set<string>();
  let before: string | undefined;
  for (let pages = 1; pages <= MAX_MESSAGE_NAVIGATION_PAGES; pages++) {
    signal.throwIfAborted();
    const page = await load(projectId, conversationId, before, signal);
    signal.throwIfAborted();
    if (page.messages.length > 50 || page.messages.some(message => message.conversationId !== conversationId) ||
        (page.nextBefore !== null && (!page.nextBefore || cursors.has(page.nextBefore) || !page.messages.some(message => message.id === page.nextBefore)))) {
      return { found: false, reason: 'invalid-page', pages };
    }
    for (const message of page.messages) {
      if (messages.has(message.id)) return { found: false, reason: 'invalid-page', pages };
      messages.set(message.id, message);
    }
    if (messages.has(messageId)) {
      const ordered = [...messages.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
      return { found: true, page: { messages: ordered, nextBefore: page.nextBefore }, pages };
    }
    if (!page.nextBefore) return { found: false, reason: 'not-found', pages };
    cursors.add(page.nextBefore);
    before = page.nextBefore;
  }
  return { found: false, reason: 'limit', pages: MAX_MESSAGE_NAVIGATION_PAGES };
}

/** Focus is reserved for explicit result navigation. The caller invokes this after rendering the message. */
export function focusConversationMessage(messageId: string, root: Document = document): boolean {
  const target = root.getElementById(`conversation-message-${messageId}`);
  if (!target) return false;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'center', behavior: 'instant' });
  return true;
}
