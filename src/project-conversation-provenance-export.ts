import type { DatabaseSync } from 'node:sqlite';
import { Type } from 'typebox';
import { Value } from 'typebox/value';

const text = Type.String(), count = Type.Integer({ minimum: 0 });
const strict = { additionalProperties: false };
export const conversationProvenanceSchemas = {
  conversationLinks: Type.Object({ conversationId: text, parentId: text }, strict),
  messageCitations: Type.Object({ messageId: text, ordinal: count, sourceId: text, sourceHash: text, startLine: count, endLine: count }, strict),
  messageFeedback: Type.Object({ messageId: text, rating: Type.Union([Type.Literal('positive'), Type.Literal('negative')]), updatedAt: text }, strict),
  messageAttachmentLinks: Type.Object({ messageId: text, ordinal: count, attachmentId: text }, strict)
} as const;
export type ConversationProvenanceSection = keyof typeof conversationProvenanceSchemas;

// Each join independently checks project ownership and excludes temporary and deleted conversations.
const queries: Record<ConversationProvenanceSection, string> = {
  conversationLinks: `SELECT c.id AS conversationId,p.id AS parentId FROM conversations c
    JOIN conversations p ON p.id=c.parent_id AND p.project_id=c.project_id
    WHERE c.project_id=? AND c.is_temporary=0 AND c.deleted_at IS NULL AND p.is_temporary=0 AND p.deleted_at IS NULL ORDER BY c.created_at,c.id`,
  messageCitations: `SELECT mc.message_id AS messageId,mc.ordinal,mc.source_id AS sourceId,mc.source_hash AS sourceHash,
    mc.start_line AS startLine,mc.end_line AS endLine FROM message_citations mc JOIN messages m ON m.id=mc.message_id
    JOIN conversations c ON c.id=m.conversation_id WHERE c.project_id=? AND c.is_temporary=0 AND c.deleted_at IS NULL ORDER BY m.created_at,m.id,mc.ordinal`,
  messageFeedback: `SELECT f.message_id AS messageId,f.rating,f.updated_at AS updatedAt FROM message_feedback f
    JOIN messages m ON m.id=f.message_id JOIN conversations c ON c.id=m.conversation_id
    WHERE c.project_id=? AND c.is_temporary=0 AND c.deleted_at IS NULL ORDER BY m.created_at,m.id`,
  messageAttachmentLinks: `SELECT ma.message_id AS messageId,ma.ordinal,ma.attachment_id AS attachmentId FROM message_attachments ma
    JOIN messages m ON m.id=ma.message_id JOIN conversations c ON c.id=m.conversation_id
    JOIN conversation_attachments a ON a.id=ma.attachment_id AND a.project_id=c.project_id
    JOIN conversations ac ON ac.id=a.conversation_id AND ac.project_id=c.project_id
    WHERE c.project_id=? AND c.is_temporary=0 AND c.deleted_at IS NULL AND ac.is_temporary=0 AND ac.deleted_at IS NULL
    ORDER BY m.created_at,m.id,ma.ordinal`
};

export function* readConversationProvenanceRows(db: DatabaseSync, projectId: string, section: ConversationProvenanceSection) {
  for (const row of db.prepare(queries[section]).iterate(projectId)) {
    const result = { ...row };
    if (!Value.Check(conversationProvenanceSchemas[section], result)) throw new Error('PROJECT_CONVERSATION_PROVENANCE_CORRUPT');
    yield result;
  }
}
