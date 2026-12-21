import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OllamaEmbeddings } from '../src/ollama-embeddings.js';
import { SemanticMemoryIndex } from '../src/semantic-memory.js';
import { Store } from '../src/storage.js';
import { memoryRetrievalDataset as dataset } from './fixtures/memory-retrieval-v1.js';
import { retrievalMetrics } from './fixtures/retrieval-metrics.js';

if (process.argv.length !== 3 || process.argv[2] !== '--live') {
  console.error('Usage: pnpm exec tsx scripts/evaluate-memory-retrieval.ts --live');
  process.exitCode = 2;
} else {
  const directory = await mkdtemp(join(tmpdir(), 'echa-memory-eval-'));
  const signal = AbortSignal.timeout(600_000), k = 4;
  let store: Store | undefined, stage = 'configuration';
  try {
    const embeddings = new OllamaEmbeddings({ endpoint: process.env.ECHA_OLLAMA_EMBEDDING_URL ?? 'http://127.0.0.1:11411',
      model: process.env.ECHA_OLLAMA_EMBEDDING_MODEL ?? 'nomic-embed-text:latest', timeoutMs: 90_000 });
    store = new Store(join(directory, 'evaluation.db'));
    const project = store.createProject('Synthetic evaluation');
    const ids = new Map<string, string>();
    for (const [ordinal, [id, content]] of dataset.memories.entries()) {
      const memory = store.createMemory(project.id, content!, 'synthetic');
      ids.set(memory.id, id!);
      // Stable lexical tie-breaking, independent of random database IDs and clock resolution.
      store.db.prepare('UPDATE memories SET updated_at=? WHERE id=?')
        .run(new Date(Date.UTC(2025, 0, 1, 0, 0, ordinal)).toISOString(), memory.id);
    }
    const index = new SemanticMemoryIndex(store, embeddings);
    stage = 'build';
    const start = performance.now(), status = await index.build(project.id, signal);
    const buildMs = Math.round(performance.now() - start);
    const cases: Array<{ id: string; lexical: ReturnType<typeof retrievalMetrics>; semantic: ReturnType<typeof retrievalMetrics>; lexicalMs: number; semanticMs: number }> = [];
    stage = 'search';
    for (const [id, query, relevant] of dataset.queries) {
      signal.throwIfAborted();
      const before = performance.now();
      const lexical = store.retrieveMemories(project.id, query, k) ?? [];
      const lexicalMs = Math.round(performance.now() - before);
      const semanticStart = performance.now();
      const semantic = await index.search(project.id, query, k, signal);
      const semanticMs = Math.round(performance.now() - semanticStart);
      const labels = (items: typeof lexical) => items.map(item => ids.get(item.id) ?? 'unknown');
      cases.push({ id, lexical: retrievalMetrics(labels(lexical), relevant, k), semantic: retrievalMetrics(labels(semantic), relevant, k), lexicalMs, semanticMs });
    }
    const identity = await embeddings.resolveIdentity(signal);
    // Reject a run whose model tag changed during evaluation.
    const finalStatus = await index.status(project.id, signal);
    if (finalStatus.state !== 'ready') throw new Error('MODEL_CHANGED');
    const average = (kind: 'lexical' | 'semantic') => Object.fromEntries((['recall', 'reciprocalRank', 'ndcg'] as const)
      .map(metric => [metric, Number((cases.reduce((sum, item) => sum + item[kind][metric], 0) / cases.length).toFixed(4))]));
    console.log(JSON.stringify({ dataset: dataset.version, datasetSha256: createHash('sha256').update(JSON.stringify(dataset)).digest('hex'),
      evidence: 'live-local-embeddings-synthetic', model: identity.model, digest: identity.digest, dimensions: status.dimensions,
      k, memories: dataset.memories.length, queries: cases.length, buildMs, lexical: average('lexical'), semantic: average('semantic'), cases }));
  } catch {
    console.error(JSON.stringify({ passed: false, stage, reason: signal.aborted ? 'deadline-exceeded' : 'evaluation-failed' }));
    process.exitCode = 1;
  } finally {
    store?.close();
    try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); }
    catch { console.error('Isolated evaluation cleanup failed.'); process.exitCode = 1; }
  }
}
