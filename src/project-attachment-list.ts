import type { DatabaseSync } from 'node:sqlite';
import { Type } from 'typebox';
import { redactSecrets } from './secret-redaction.js';
import { UNBOUND_ATTACHMENT_RETENTION_MS } from './attachment-retention.js';

export const projectAttachmentMetadataSchema = Type.Object({ id: Type.String(), conversationId: Type.String(), name: Type.String(),
  conversationView: Type.Union([Type.Literal('active'), Type.Literal('archived')]),
  messageId: Type.Union([Type.String(), Type.Null()]),
  format: Type.String({ enum: ['text', 'markdown', 'code', 'html', 'json', 'xml', 'csv', 'tsv', 'pdf', 'docx', 'xlsx', 'pptx', 'image'] }),
  byteLength: Type.Integer({ minimum: 1, maximum: 2_000_000 }), sha256: Type.String({ pattern: '^[a-f0-9]{64}$' }), createdAt: Type.String()
}, { additionalProperties: false });
export const projectAttachmentListSchema = Type.Object({ attachments: Type.Array(projectAttachmentMetadataSchema, { maxItems: 100 }),
  nextCursor: Type.Union([Type.String(), Type.Null()]) }, { additionalProperties: false });
export const projectAttachmentCursorSchema = Type.String({ minLength: 1, maxLength: 512 });
type Cursor = { projectId: string; createdAt: string; id: string };

function decodeCursor(cursor: string, projectId: string): Cursor {
  try {
    if (!/^[A-Za-z0-9_-]{1,512}$/u.test(cursor)) throw new Error();
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Cursor;
    if (!value || Object.keys(value).sort().join(',') !== 'createdAt,id,projectId' || value.projectId !== projectId ||
        typeof value.id !== 'string' || !/^[a-f0-9-]{36}$/u.test(value.id) || typeof value.createdAt !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value.createdAt) || !Number.isFinite(Date.parse(value.createdAt))) throw new Error();
    return value;
  } catch { throw new Error('INVALID_ATTACHMENT_CURSOR'); }
}

/** Project-scoped metadata only. The SQL never selects attachment bytes or extracted text. */
export function listProjectAttachments(db: DatabaseSync, projectId: string, limit: number, cursor?: string, knownSecrets: readonly string[] = []) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('INVALID_ATTACHMENT_LIMIT');
  if (!db.prepare('SELECT 1 FROM projects WHERE id=?').get(projectId)) throw new Error('PROJECT_NOT_FOUND');
  const before = cursor === undefined ? undefined : decodeCursor(cursor, projectId);
  const cutoff = new Date(Date.now() - UNBOUND_ATTACHMENT_RETENTION_MS).toISOString();
  const rows = db.prepare(`SELECT a.id,a.conversation_id AS conversationId,CASE WHEN c.archived_at IS NULL THEN 'active' ELSE 'archived' END AS conversationView,
    (SELECT m.id FROM message_attachments ma JOIN messages m ON m.id=ma.message_id
      WHERE ma.attachment_id=a.id AND m.conversation_id=a.conversation_id ORDER BY m.created_at,m.id LIMIT 1) AS messageId,
    a.name,a.format,a.byte_length AS byteLength,
    a.sha256,a.created_at AS createdAt FROM conversation_attachments a
    JOIN conversations c ON c.id=a.conversation_id AND c.project_id=a.project_id
    WHERE a.project_id=? AND c.is_temporary=0 AND c.deleted_at IS NULL AND (c.expires_at IS NULL OR c.expires_at>?)
    AND (a.created_at>? OR EXISTS(SELECT 1 FROM message_attachments ma WHERE ma.attachment_id=a.id))
    AND (? IS NULL OR a.created_at<? OR (a.created_at=? AND a.id<?))
    ORDER BY a.created_at DESC,a.id DESC LIMIT ?`).all(projectId, new Date().toISOString(), cutoff,
      before?.createdAt ?? null, before?.createdAt ?? null, before?.createdAt ?? null, before?.id ?? null, limit + 1) as Array<{
        id: string; conversationId: string; conversationView: 'active' | 'archived'; messageId: string | null;
        name: string; format: string; byteLength: number; sha256: string; createdAt: string }>;
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const attachments = page.map(row => {
    let name = redactSecrets(row.name.split(/[\\/]/u).at(-1) ?? 'Attachment');
    for (const secret of knownSecrets) if (secret) name = name.split(secret).join('[REDACTED]');
    return { ...row, name: name.replace(/[\x00-\x1f\x7f]/gu, '').slice(0, 255) || 'Attachment' };
  });
  return { attachments, nextCursor: rows.length > limit && last ? Buffer.from(JSON.stringify({ projectId, createdAt: last.createdAt, id: last.id })).toString('base64url') : null };
}
