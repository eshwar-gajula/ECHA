import type { KnowledgeSearchResult, Store } from './storage.js';

/** Resolve a bounded set of same-content sources within the requesting project.
 * Each path still requires independent filesystem verification before use. */
export function knowledgeCandidateAlternates(store: Store, projectId: string, candidate: KnowledgeSearchResult): KnowledgeSearchResult[] {
  const rows = store.db.prepare(`SELECT CAST(id AS TEXT) AS sourceId,relative_path AS path,sha256,
    byte_length AS bytes,modified_at AS modifiedAt,indexed_at AS indexedAt FROM knowledge_documents
    WHERE project_id=? AND sha256=? AND id<>? ORDER BY relative_path,id LIMIT 3`)
    .all(projectId, candidate.sha256, Number(candidate.sourceId)) as Array<Pick<KnowledgeSearchResult,
      'sourceId' | 'path' | 'sha256' | 'bytes' | 'modifiedAt' | 'indexedAt'>>;
  return rows.map(row => ({ ...candidate, ...row, bytes: Number(row.bytes) }));
}
