import { createHash } from 'node:crypto';
import type { OllamaEmbeddings } from '../../src/ollama-embeddings.js';
import { SemanticMemoryIndex } from '../../src/semantic-memory.js';
import type { Store, MemoryItem } from '../../src/storage.js';
import { projectMemoryHoldout } from './project-memory-holdout-v1.js';
import { retrievalMetrics } from './retrieval-metrics.js';

/** Fixed paraphrases held out from the lexical query set. Labels refer to the synthetic corpus. */
export const semanticMemoryHoldout = {
  version: 'semantic-memory-holdout-v1',
  corpus: projectMemoryHoldout.projects,
  queries: [
    ['s01', 'atlas', 'At what time is the data protection job scheduled?', ['a01']],
    ['s02', 'beacon', 'When does the database snapshot job execute?', ['b01']],
    ['s03', 'atlas', 'What is the credential renewal interval?', ['a02']],
    ['s04', 'beacon', 'How frequently must signing credentials be replaced?', ['b02']],
    ['s05', 'atlas', 'How will a customer receive their money back?', ['a03']],
    ['s06', 'beacon', 'What form does a reimbursement take?', ['b03']],
    ['s07', 'atlas', 'Where are new builds sent before release?', ['a04']],
    ['s08', 'beacon', 'Who can receive a newly published build?', ['b04']],
    ['s09', 'atlas', 'Who is responsible for follow-up after an outage?', ['a05']],
    ['s10', 'beacon', 'What details are recorded after an outage?', ['b05']],
    ['s11', 'atlas', 'When can a customer reach the help desk?', ['a06']],
    ['s12', 'beacon', 'Is help available overnight?', ['b06']],
    ['s13', 'atlas', 'How long are test environment snapshots kept?', ['a07']],
    ['s14', 'atlas', 'What color is used for the customer portal?', ['a08']]
  ]
} as const;

type Embeddings = Pick<OllamaEmbeddings, 'resolveIdentity' | 'embed'>;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Evaluate real SQLite indexes in an isolated store. The caller owns the store and evidence label. */
export async function evaluateSemanticMemoryHoldout(store: Store, client: Embeddings, signal: AbortSignal,
  evidence: 'test-adapter' | 'live-local-embeddings', k = 4) {
  if (!Number.isSafeInteger(k) || k < 1 || k > 12) throw new Error('INVALID_HOLDOUT_K');
  signal.throwIfAborted();
  const identity = await client.resolveIdentity(signal);
  const projects = new Map<string, string>();
  const labels = new Map<string, { label: string; project: string }>();
  const owners = new Map<string, string>();
  for (const [name, corpus] of Object.entries(semanticMemoryHoldout.corpus)) {
    const project = store.createProject(`Semantic holdout ${name}`);
    projects.set(name, project.id);
    for (const [ordinal, [label, content]] of corpus.entries()) {
      if (!label || !content || owners.has(label)) throw new Error('INVALID_HOLDOUT_LABEL');
      const item = store.createMemory(project.id, content, 'synthetic-holdout');
      store.db.prepare('UPDATE memories SET updated_at=? WHERE id=?')
        .run(new Date(Date.UTC(2025, 0, 1, 0, 0, ordinal)).toISOString(), item.id);
      labels.set(item.id, { label, project: name });
      owners.set(label, name);
    }
  }
  const index = new SemanticMemoryIndex(store, client);
  const buildStart = performance.now();
  let dimensions: number | undefined;
  for (const project of projects.values()) {
    const status = await index.build(project, signal);
    if (status.model !== identity.model || !status.dimensions || dimensions && dimensions !== status.dimensions)
      throw new Error('HOLDOUT_MODEL_CHANGED');
    dimensions = status.dimensions;
  }
  const buildMs = Math.round(performance.now() - buildStart);
  const cases = [];
  for (const [id, name, query, relevant] of semanticMemoryHoldout.queries) {
    signal.throwIfAborted();
    const project = projects.get(name);
    if (!project || !relevant.length || relevant.some(label => owners.get(label) !== name)) throw new Error('INVALID_HOLDOUT_JUDGMENT');
    const start = performance.now();
    const lexical = store.retrieveMemories(project, query, k);
    const lexicalMs = Math.round(performance.now() - start);
    if (!lexical) throw new Error('HOLDOUT_PROJECT_MISSING');
    const semanticStart = performance.now();
    const semantic = await index.search(project, query, k, AbortSignal.any([signal, AbortSignal.timeout(60_000)]));
    const semanticMs = Math.round(performance.now() - semanticStart);
    const rank = (items: MemoryItem[]) => items.map(item => {
      const label = labels.get(item.id);
      if (item.projectId !== project || !label || label.project !== name || !store.getMemory(project, item.id))
        throw new Error('HOLDOUT_PROJECT_LEAK');
      return label.label;
    });
    const lexicalRanks = rank(lexical), semanticRanks = rank(semantic);
    cases.push({ id, project: name, lexicalRanks, semanticRanks, lexical: retrievalMetrics(lexicalRanks, relevant, k),
      semantic: retrievalMetrics(semanticRanks, relevant, k), lexicalMs, semanticMs });
  }
  // Revalidate every index and the original identity after all queries.
  for (const project of projects.values()) {
    const status = await index.status(project, signal);
    if (status.state !== 'ready' || status.dimensions !== dimensions) throw new Error('HOLDOUT_MODEL_CHANGED');
  }
  const finalIdentity = await client.resolveIdentity(signal);
  if (identity.model !== finalIdentity.model || identity.digest !== finalIdentity.digest) throw new Error('HOLDOUT_MODEL_CHANGED');
  const mean = (kind: 'lexical' | 'semantic') => Object.fromEntries((['recall', 'reciprocalRank', 'ndcg'] as const)
    .map(metric => [metric, Number((cases.reduce((sum, item) => sum + item[kind][metric], 0) / cases.length).toFixed(4))]));
  return { dataset: semanticMemoryHoldout.version, datasetSha256: digest(semanticMemoryHoldout), evidence,
    model: identity.model, digest: identity.digest, dimensions, k, projects: projects.size, memories: labels.size,
    queries: cases.length, buildMs, lexical: mean('lexical'), semantic: mean('semantic'), cases };
}
