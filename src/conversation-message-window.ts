import type { DatabaseSync } from 'node:sqlite';
import type { Message } from './storage.js';

type WindowMessageRow = Omit<Message, 'citations' | 'attachments' | 'feedback' | 'modelProvenance'>;
export type ConversationMessageWindow = { rows: WindowMessageRow[]; nextBefore: string | null; nextAfter: string | null };

export type MessageNavigationView = 'active' | 'archived';

// Navigation always excludes temporary and deleted conversations. The view must match the current lifecycle.
function navigableConversation(db: DatabaseSync, projectId: string, conversationId: string, view: MessageNavigationView) {
  if (view !== 'active' && view !== 'archived') return false;
  return Boolean(db.prepare(`SELECT 1 FROM conversations WHERE project_id=? AND id=?
    AND ${view === 'active' ? 'archived_at IS NULL' : 'archived_at IS NOT NULL'} AND deleted_at IS NULL AND is_temporary=0
    AND (expires_at IS NULL OR expires_at>?)`).get(projectId, conversationId, new Date().toISOString()));
}

const fields = 'SELECT id,conversation_id AS conversationId,role,content,created_at AS createdAt FROM messages WHERE conversation_id=?';

/** Read a bounded window around a selected message without replaying all later pages. */
export function readConversationMessageWindow(db: DatabaseSync, projectId: string, conversationId: string,
  messageId: string, view: MessageNavigationView = 'active'): ConversationMessageWindow | undefined {
  if (!navigableConversation(db, projectId, conversationId, view)) return undefined;
  const target = db.prepare(fields + ' AND id=?').get(conversationId, messageId) as WindowMessageRow | undefined;
  if (!target) return undefined;
  const older = db.prepare(fields + ' AND (created_at,id)<(?,?) ORDER BY created_at DESC,id DESC LIMIT 25')
    .all(conversationId, target.createdAt, target.id) as WindowMessageRow[];
  const newer = db.prepare(fields + ' AND (created_at,id)>(?,?) ORDER BY created_at,id LIMIT 26')
    .all(conversationId, target.createdAt, target.id) as WindowMessageRow[];
  const rows = [...older.slice(0, 24).reverse(), target, ...newer.slice(0, 25)];
  return { rows, nextBefore: older.length > 24 ? rows[0]!.id : null,
    nextAfter: newer.length > 25 ? rows.at(-1)!.id : null };
}

/** Read the next page after a window's last message in the selected lifecycle view. */
export function readConversationMessagesAfter(db: DatabaseSync, projectId: string, conversationId: string,
  after: string, view: MessageNavigationView = 'active'): { rows: WindowMessageRow[]; nextAfter: string | null } | undefined {
  if (!navigableConversation(db, projectId, conversationId, view)) return undefined;
  const cursor = db.prepare(fields + ' AND id=?').get(conversationId, after) as WindowMessageRow | undefined;
  if (!cursor) throw new Error('INVALID_MESSAGE_CURSOR');
  const rows = db.prepare(fields + ' AND (created_at,id)>(?,?) ORDER BY created_at,id LIMIT 51')
    .all(conversationId, cursor.createdAt, cursor.id) as WindowMessageRow[];
  return { rows: rows.slice(0, 50), nextAfter: rows.length > 50 ? rows[49]!.id : null };
}
