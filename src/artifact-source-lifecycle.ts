/** SQL predicate for an artifact alias. A deliberately detached artifact is independent. */
export const visibleArtifactSource = (alias: 'a' | 'project_artifacts') => `(${alias}.conversation_id IS NULL OR EXISTS(
  SELECT 1 FROM conversations c WHERE c.id=${alias}.conversation_id AND c.project_id=${alias}.project_id
    AND c.is_temporary=0 AND c.deleted_at IS NULL AND (c.expires_at IS NULL OR c.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now'))))`;

/** Retain explicitly saved artifacts and revisions as independent copies when their source is purged.
 * Run inside the same transaction as the conversation purge. */
export function scrubArtifactSourceEvents(db: import('node:sqlite').DatabaseSync, projectId: string, conversationId: string): void {
  db.prepare(`UPDATE events SET payload=json_remove(payload,'$.conversationId','$.sourceMessageId')
    WHERE scope_id=? AND type IN ('artifact.created','artifact.deleted') AND json_extract(payload,'$.conversationId')=?`)
    .run(projectId, conversationId);
}

export function detachPurgedArtifactSources(db: import('node:sqlite').DatabaseSync, projectId: string, conversationId: string): void {
  scrubArtifactSourceEvents(db, projectId, conversationId);
  db.prepare('UPDATE project_artifacts SET conversation_id=NULL,source_message_id=NULL WHERE project_id=? AND conversation_id=?')
    .run(projectId, conversationId);
}
