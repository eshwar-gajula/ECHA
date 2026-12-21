import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import { verifyKnowledgeSearchResults } from './knowledge-index.js';
import type { KnowledgeSearchResult, Store } from './storage.js';

function contained(root: string, candidate: string): boolean {
  const path = relative(root, candidate);
  return path === '' || (path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path));
}

export type VerifiedKnowledgeSearch = {
  results: KnowledgeSearchResult[];
  staleCount: number;
  needsSync: boolean;
};

/** Fence asynchronous retrieval and filesystem verification to the same index
 * generation and workspace boundary. A concurrent sync must never publish an
 * earlier index's results under the current project state. */
export async function verifiedKnowledgeSearch(
  store: Store, projectId: string,
  search: () => Promise<KnowledgeSearchResult[] | undefined> | KnowledgeSearchResult[] | undefined,
  boundary: () => Promise<string>, signal?: AbortSignal
): Promise<VerifiedKnowledgeSearch> {
  const index = store.getKnowledgeIndex(projectId);
  const generation = store.getKnowledgeSyncGeneration(projectId);
  if (!index || generation === undefined) throw new Error('PROJECT_NOT_FOUND');
  if (!index.rootPath) return { results: [], staleCount: 0, needsSync: false };
  const check = () => {
    signal?.throwIfAborted();
    if (store.getKnowledgeSyncGeneration(projectId) !== generation ||
        store.getKnowledgeIndex(projectId)?.rootPath !== index.rootPath) throw new Error('KNOWLEDGE_SEARCH_CONFLICT');
  };
  check();
  const candidates = await search();
  check();
  if (!candidates) throw new Error('PROJECT_NOT_FOUND');
  // A candidate's source ID, path and hash must describe the same current
  // project record. A foreign ID cannot inherit a locally matching file hash.
  let rejected = 0;
  const scoped = candidates.flatMap(candidate => {
    const source = store.getKnowledgeSource(projectId, candidate.sourceId);
    if (!source || source.path !== candidate.path || source.sha256 !== candidate.sha256) { rejected++; return []; }
    return [{ ...candidate, bytes: source.bytes, modifiedAt: source.modifiedAt, indexedAt: source.indexedAt }];
  });
  const withheld = (): VerifiedKnowledgeSearch => ({ results: [], staleCount: candidates.length, needsSync: candidates.length > 0 });
  try {
    const allowed = await realpath(await boundary());
    const root = await realpath(index.rootPath);
    check();
    // The stored root is canonical at sync time. A replacement symlink must
    // not inherit the former root's source identities, even inside the boundary.
    if (relative(index.rootPath, root) !== '' || !contained(allowed, root)) return withheld();
    const verified = await verifyKnowledgeSearchResults(root, scoped, signal, allowed);
    const allowedAfter = await realpath(await boundary());
    const rootAfter = await realpath(index.rootPath);
    check();
    if (allowed !== allowedAfter || root !== rootAfter || !contained(allowedAfter, rootAfter)) return withheld();
    const staleCount = verified.staleCount + rejected;
    return { results: verified.results.slice(0, 20), staleCount, needsSync: staleCount > 0 };
  } catch (error) {
    check();
    // A boundary or source that cannot be resolved is withheld in full.
    return withheld();
  }
}
