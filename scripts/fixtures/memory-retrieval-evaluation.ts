import { createHash } from 'node:crypto';
import type { OllamaEmbeddings } from '../../src/ollama-embeddings.js';
import { SemanticMemoryIndex } from '../../src/semantic-memory.js';
import { fuseMemoryRanks } from '../../src/memory-rank-fusion.js';
import { Store, type MemoryItem } from '../../src/storage.js';
import { retrievalMetrics } from './retrieval-metrics.js';

/** Synthetic, manually judged memories. The second project is an isolation canary. */
export const memoryAcceptanceCorpus = {
  version: 'memory-acceptance-v1',
  memories: [
    ['backup', 'The staging database backup runs every Sunday at 02:00 UTC.'],
    ['restore', 'Restore staging database backups to an isolated recovery instance first.'],
    ['billing', 'Refunds return to the original payment method within five business days.'],
    ['invoice', 'Invoice corrections are reviewed by the billing team on weekdays.'],
    ['updates', 'Maya prefers concise written status reports with decisions.'],
    ['meetings', 'Maya prefers meeting agendas sent one day before a meeting.'],
    ['keys', 'Production API signing keys rotate every ninety days.'],
    ['alerts', 'The monitoring dashboard alerts when queue latency exceeds thirty seconds.'],
    ['docs', 'Documentation deploys from the docs branch after link validation.'],
    ['coffee', 'The kitchen coffee grinder uses a medium setting for filter coffee.'],
    ['room', 'The conference room display connects through HDMI.'],
    ['travel', 'Travel expenses need receipts and finance approval.']
  ],
  privateMemories: [
    ['private-backup', 'The staging database backup runs every Sunday at 02:00 UTC. Private project override.'],
    ['private-billing', 'Refunds return immediately in the private project.'],
    ['private-preference', 'Maya prefers long verbal status reports.']
  ],
  queries: [
    ['q01', 'When is the staging database backup?', ['backup']],
    ['q02', 'How should I restore staging database backups?', ['restore']],
    ['q03', 'What is the refund payment timeline?', ['billing']],
    ['q04', 'Who reviews invoice corrections?', ['invoice']],
    ['q05', 'What communication preferences does Maya have?', ['updates', 'meetings']],
    ['q06', 'How often are production API signing keys rotated?', ['keys']],
    ['q07', 'What queue latency triggers monitoring alerts?', ['alerts']],
    ['q08', 'What must pass before documentation deploys?', ['docs']],
    ['q09', 'What connector does the conference room display use?', ['room']],
    ['q10', 'When should I water the greenhouse tomatoes?', []]
  ]
} as const;

type Embeddings = Pick<OllamaEmbeddings, 'resolveIdentity' | 'embed'>;
type Failure = 'timeout' | 'unavailable' | null;

/** Evaluate actual SQLite retrieval and semantic search against synthetic data only.
 * The caller supplies a fresh isolated store and explicitly identifies the embedding evidence.
 */
export async function evaluateMemoryAcceptance(store: Store, client: Embeddings, signal: AbortSignal,
  evidence: 'test-adapter' | 'live-local-embeddings') {
  signal.throwIfAborted();
  const project = store.createProject('Synthetic retrieval evaluation');
  const privateProject = store.createProject('Synthetic isolation canary');
  const labels = new Map<string, string>();
  let ordinal = 0;
  for (const [projectId, corpus] of [[project.id, memoryAcceptanceCorpus.memories],
    [privateProject.id, memoryAcceptanceCorpus.privateMemories]] as const) {
    for (const [label, content] of corpus) {
      const memory = store.createMemory(projectId, content, 'synthetic-evaluation');
      labels.set(memory.id, label);
      store.db.prepare('UPDATE memories SET updated_at=? WHERE id=?')
        .run(new Date(Date.UTC(2025, 0, 1, 0, 0, ordinal++)).toISOString(), memory.id);
    }
  }
  const index = new SemanticMemoryIndex(store, client), k = 4;
  const identity = await client.resolveIdentity(signal).catch(() => { signal.throwIfAborted(); return undefined; });
  const started = performance.now();
  let buildFailure: Failure = null, status: Awaited<ReturnType<typeof index.build>> | undefined;
  try { status = await index.build(project.id, signal); }
  catch { signal.throwIfAborted(); buildFailure = 'unavailable'; }
  const buildMs = Math.round(performance.now() - started);
  const cases = [];
  for (const [id, query, relevant] of memoryAcceptanceCorpus.queries) {
    signal.throwIfAborted();
    const lexStart = performance.now();
    const lexical = store.retrieveMemories(project.id, query, k) ?? [];
    const lexicalMs = Math.round(performance.now() - lexStart);
    const semStart = performance.now();
    let semantic: MemoryItem[] = [], failure: Failure = buildFailure;
    if (!failure) {
      const timeout = AbortSignal.timeout(2500);
      try { semantic = await index.search(project.id, query, k, AbortSignal.any([signal, timeout])); }
      catch { signal.throwIfAborted(); failure = timeout.aborted ? 'timeout' : 'unavailable'; }
    }
    const semanticMs = Math.round(performance.now() - semStart);
    const hybrid = semantic.length ? fuseMemoryRanks([lexical, semantic], k) : lexical;
    for (const item of [...lexical, ...semantic, ...hybrid]) {
      if (item.projectId !== project.id || !store.getMemory(project.id, item.id)) throw new Error('RETRIEVAL_SCOPE_BREACH');
    }
    const score = (items: MemoryItem[]) => {
      const ids = items.map(item => labels.get(item.id) ?? 'unknown');
      const hits = new Set(ids.slice(0, k).filter(label => (relevant as readonly string[]).includes(label))).size;
      return { precisionAtK: hits / k, ...(relevant.length ? retrievalMetrics(ids, relevant, k) :
        { recall: 0, reciprocalRank: 0, ndcg: 0 }) };
    };
    cases.push({ id, hasJudgments: relevant.length > 0, lexical: score(lexical), hybrid: score(hybrid),
      lexicalMs, semanticMs, failure });
  }
  const mean = (kind: 'lexical' | 'hybrid') => {
    const judged = cases.filter(item => item.hasJudgments);
    return Object.fromEntries((['precisionAtK', 'recall', 'reciprocalRank', 'ndcg'] as const)
      .map(metric => [metric, Number((judged.reduce((sum, item) => sum + item[kind][metric], 0) / judged.length).toFixed(4))]));
  };
  const finalStatus = status ? await index.status(project.id, signal).catch(() => { signal.throwIfAborted(); return undefined; }) : undefined;
  if (status && finalStatus?.state !== 'ready') throw new Error('RETRIEVAL_INDEX_CHANGED');
  const finalIdentity = status ? await client.resolveIdentity(signal) : undefined;
  if (status && (!identity || !finalIdentity || identity.model !== finalIdentity.model || identity.digest !== finalIdentity.digest)) {
    throw new Error('RETRIEVAL_INDEX_CHANGED');
  }
  return { dataset: memoryAcceptanceCorpus.version,
    datasetSha256: createHash('sha256').update(JSON.stringify(memoryAcceptanceCorpus)).digest('hex'), evidence,
    model: status?.model ?? null, digest: finalIdentity?.digest ?? null, dimensions: status?.dimensions ?? null, k,
    memories: memoryAcceptanceCorpus.memories.length, isolationCanaries: memoryAcceptanceCorpus.privateMemories.length,
    queries: cases.length, buildMs, buildFailure, failures: cases.filter(item => item.failure).length,
    lexical: mean('lexical'), hybrid: mean('hybrid'), cases };
}
