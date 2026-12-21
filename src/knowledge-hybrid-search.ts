import { fuseKnowledgeResults } from './knowledge-semantic.js';
import { realpath } from 'node:fs/promises';
import { verifiedKnowledgeSearch, type VerifiedKnowledgeSearch } from './knowledge-search-verification.js';
import type { KnowledgeSearchResult, Store } from './storage.js';

/** Verify each bounded candidate list before fusion so stale hits cannot win
 * ranking votes or displace current hits. Both lists must share a generation. */
export async function searchHybridKnowledge(store: Store, projectId: string, query: string,
  semantic: () => Promise<KnowledgeSearchResult[]>, boundary: () => Promise<string>, signal?: AbortSignal): Promise<VerifiedKnowledgeSearch> {
  const generation = store.getKnowledgeSyncGeneration(projectId);
  const root = store.getKnowledgeIndex(projectId)?.rootPath;
  if (generation === undefined) throw new Error('PROJECT_NOT_FOUND');
  if (!query.trim() || query.length > 200 || query.includes('\0')) throw new Error('INVALID_KNOWLEDGE_QUERY');
  const meaningCandidates = await semantic();
  signal?.throwIfAborted();
  if (meaningCandidates.length > 20) throw new Error('SEMANTIC_INDEX_LIMIT');
  const allowed = await realpath(await boundary());
  // Both branches must use the same permitted boundary, including when the
  // configured root is replaced while one branch is verifying files.
  const sameBoundary = async () => {
    if (await realpath(await boundary()) !== allowed) throw new Error('KNOWLEDGE_SEARCH_CONFLICT');
    return allowed;
  };
  const lexicalCandidates = store.searchKnowledgeDocuments(projectId, query, 20, true);
  if (!lexicalCandidates) throw new Error('PROJECT_NOT_FOUND');
  const [lexical, meaning] = await Promise.all([
    verifiedKnowledgeSearch(store, projectId, () => lexicalCandidates, sameBoundary, signal),
    verifiedKnowledgeSearch(store, projectId, () => meaningCandidates, sameBoundary, signal)
  ]);
  await sameBoundary();
  signal?.throwIfAborted();
  if (store.getKnowledgeSyncGeneration(projectId) !== generation || store.getKnowledgeIndex(projectId)?.rootPath !== root)
    throw new Error('KNOWLEDGE_SEARCH_CONFLICT');
  // A file can appear in both lists. Report distinct withheld source versions.
  const key = (item: KnowledgeSearchResult) => `${item.sourceId}:${item.sha256}`;
  const lexicalIds = new Set(lexical.results.map(key)), meaningIds = new Set(meaning.results.map(key));
  const staleCount = new Set([...lexicalCandidates.filter(item => !lexicalIds.has(key(item))),
    ...meaningCandidates.filter(item => !meaningIds.has(key(item)))].map(key)).size;
  return { results: fuseKnowledgeResults(lexical.results, meaning.results, 20), staleCount, needsSync: lexical.needsSync || meaning.needsSync };
}
