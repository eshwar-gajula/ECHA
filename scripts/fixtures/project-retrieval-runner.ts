import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { containsLikelySecretContent, isPrivateWorkspacePath } from '../../src/workspace-policy.js';
import { fuseKnowledgeResults, KnowledgeSemanticIndex } from '../../src/knowledge-semantic.js';
import type { OllamaEmbeddings } from '../../src/ollama-embeddings.js';
import { Store, type KnowledgeDocumentInput } from '../../src/storage.js';
import { projectRetrievalDataset } from './project-retrieval-v1.js';
import { retrievalMetrics } from './retrieval-metrics.js';

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/** Read only the reviewed corpus, refusing symlinks, oversized files and secret-shaped content. */
export async function loadProjectCorpus(root: string): Promise<KnowledgeDocumentInput[]> {
  const base = await realpath(root);
  return Promise.all(projectRetrievalDataset.files.map(async path => {
    if (isPrivateWorkspacePath(path)) throw new Error('CORPUS_REJECTED');
    const requested = resolve(base, path), actual = await realpath(requested);
    const rel = relative(base, actual);
    if (actual !== requested || !rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('CORPUS_REJECTED');
    const metadata = await stat(actual);
    if (!metadata.isFile() || metadata.nlink !== 1 || metadata.size > 256_000 || metadata.size < 1) throw new Error('CORPUS_REJECTED');
    const bytes = await readFile(actual);
    if (bytes.length !== metadata.size) throw new Error('CORPUS_CHANGED');
    const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (content.includes('\0') || containsLikelySecretContent(content)) throw new Error('CORPUS_REJECTED');
    return { path, content, sha256: sha256(content), bytes: bytes.length, modifiedAt: metadata.mtime.toISOString() };
  }));
}

type Embeddings = Pick<OllamaEmbeddings, 'resolveIdentity' | 'embed'>;

/** Uses the application's actual SQLite lexical search, semantic index and reciprocal-rank fusion. */
export async function evaluateProjectRetrieval(store: Store, documents: KnowledgeDocumentInput[], client: Embeddings,
  signal: AbortSignal, evidence: 'live-local-embeddings' | 'test-adapter') {
  signal.throwIfAborted();
  const project = store.createProject('Retrieval evaluation');
  store.syncKnowledgeDocuments(project.id, process.cwd(), documents, null);
  const index = new KnowledgeSemanticIndex(store, client);
  const start = performance.now();
  const status = await index.build(project.id, signal);
  const buildMs = Math.round(performance.now() - start), k = 4;
  const cases = [];
  for (const [id, query, relevant] of projectRetrievalDataset.queries) {
    signal.throwIfAborted();
    const lexicalStart = performance.now();
    const lexical = store.searchKnowledgeDocuments(project.id, query) ?? [];
    const lexicalMs = Math.round(performance.now() - lexicalStart);
    const semanticStart = performance.now();
    let semantic: typeof lexical = [], failure: 'timeout' | 'unavailable' | null = null;
    const queryDeadline = AbortSignal.timeout(2500);
    try {
      semantic = await index.search(project.id, query, AbortSignal.any([signal, queryDeadline]));
    } catch {
      signal.throwIfAborted();
      failure = queryDeadline.aborted ? 'timeout' : 'unavailable';
    }
    const semanticMs = Math.round(performance.now() - semanticStart);
    const hybrid = semantic.length ? fuseKnowledgeResults(lexical, semantic, k) : lexical.slice(0, k);
    const labels = (items: typeof lexical) => items.map(item => item.path);
    cases.push({ id, lexical: retrievalMetrics(labels(lexical), relevant, k),
      hybrid: retrievalMetrics(labels(hybrid), relevant, k), lexicalMs, semanticMs, failure });
  }
  const identity = await client.resolveIdentity(signal);
  if ((await index.status(project.id, signal)).state !== 'ready') throw new Error('MODEL_CHANGED');
  const mean = (kind: 'lexical' | 'hybrid') => Object.fromEntries((['recall', 'reciprocalRank', 'ndcg'] as const)
    .map(metric => [metric, Number((cases.reduce((sum, item) => sum + item[kind][metric], 0) / cases.length).toFixed(4))]));
  return { dataset: projectRetrievalDataset.version, datasetSha256: sha256(JSON.stringify(projectRetrievalDataset)),
    corpusSha256: sha256(JSON.stringify(documents.map(({ path, sha256: digest }) => [path, digest]))), evidence,
    model: identity.model, digest: identity.digest, dimensions: status.dimensions, k, documents: documents.length,
    queries: cases.length, buildMs, failures: cases.filter(item => item.failure).length,
    lexical: mean('lexical'), hybrid: mean('hybrid'), cases };
}
