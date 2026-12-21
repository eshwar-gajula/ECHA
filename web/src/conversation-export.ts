import type { Conversation, Message } from './api';

export const MAX_EXPORT_PAGES = 40;
export const MAX_EXPORT_BYTES = 8 * 1024 * 1024;
type Page = { messages: Message[]; nextBefore: string | null };
type Load = (projectId: string, conversationId: string, before: string | undefined, signal: AbortSignal) => Promise<Page>;

/** Export the complete persisted conversation, refusing truncated or cross-scope pages. */
export async function exportConversation(load: Load, conversation: Conversation, signal: AbortSignal) {
  if (conversation.isTemporary) throw new Error('TEMPORARY_CONVERSATION_EXPORT_FORBIDDEN');
  if (conversation.deletedAt) throw new Error('DELETED_CONVERSATION_EXPORT_FORBIDDEN');
  const messages = new Map<string, Message>();
  const cursors = new Set<string>();
  const encoder = new TextEncoder();
  let bytes = 0;
  let before: string | undefined;
  for (let pageNumber = 0; pageNumber < MAX_EXPORT_PAGES; pageNumber++) {
    signal.throwIfAborted();
    const page = await load(conversation.projectId, conversation.id, before, signal);
    signal.throwIfAborted();
    if (!Array.isArray(page.messages) || page.messages.length > 50 ||
        page.messages.some(message => message.conversationId !== conversation.id || messages.has(message.id)) ||
        new Set(page.messages.map(message => message.id)).size !== page.messages.length ||
        (page.nextBefore !== null && (!page.nextBefore || cursors.has(page.nextBefore) || !page.messages.some(message => message.id === page.nextBefore)))) {
      throw new Error('CONVERSATION_EXPORT_INVALID_PAGE');
    }
    for (const message of page.messages) {
      bytes += encoder.encode(JSON.stringify(message)).byteLength;
      if (bytes > MAX_EXPORT_BYTES) throw new Error('CONVERSATION_EXPORT_LIMIT');
      messages.set(message.id, message);
    }
    if (page.nextBefore === null) {
      const ordered = [...messages.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
      const result = { format: 'echa-conversation', version: 1, conversation: {
        id: conversation.id, projectId: conversation.projectId, title: conversation.title,
        parentId: conversation.parentId, mode: conversation.mode, createdAt: conversation.createdAt
      }, messages: ordered };
      if (encoder.encode(JSON.stringify(result, null, 2)).byteLength > MAX_EXPORT_BYTES) throw new Error('CONVERSATION_EXPORT_LIMIT');
      return result;
    }
    cursors.add(page.nextBefore);
    before = page.nextBefore;
  }
  throw new Error('CONVERSATION_EXPORT_LIMIT');
}
