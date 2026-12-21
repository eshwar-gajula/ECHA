import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { Store } from '../../src/storage.js';
import { projectMemoryHoldout as dataset } from './project-memory-holdout-v1.js';
import { retrievalMetrics } from './retrieval-metrics.js';

/** Evaluate the production SQLite lexical retriever in fresh, synthetic projects.
 * The caller owns the isolated store. No embedding provider is contacted. */
export function evaluateProjectMemoryHoldout(store: Store, k = 4) {
  if (!Number.isSafeInteger(k) || k < 1 || k > 12) throw new Error('INVALID_HOLDOUT_K');
  const labels = new Map<string, { label: string; project: string }>();
  const projects = new Map<string, string>();
  const expected = new Map<string, string>();
  for (const [name, memories] of Object.entries(dataset.projects)) {
    const project = store.createProject(`Synthetic holdout ${name}`);
    projects.set(name, project.id);
    for (const [ordinal, [label, content]] of memories.entries()) {
      if (!label || !content || expected.has(label)) throw new Error('INVALID_HOLDOUT_LABEL');
      const memory = store.createMemory(project.id, content, 'synthetic-holdout');
      // A stable timestamp makes ties independent of database IDs and wall time.
      store.db.prepare('UPDATE memories SET updated_at=? WHERE id=?')
        .run(new Date(Date.UTC(2025, 0, 1, 0, 0, ordinal)).toISOString(), memory.id);
      labels.set(memory.id, { label, project: name });
      expected.set(label, name);
    }
  }
  const cases = dataset.queries.map(([id, name, query, relevant]) => {
    const project = projects.get(name);
    if (!project || !relevant.length || relevant.some(label => expected.get(label) !== name)) throw new Error('INVALID_HOLDOUT_JUDGMENT');
    const start = performance.now();
    const results = store.retrieveMemories(project, query, k);
    const elapsedMs = Number((performance.now() - start).toFixed(3));
    if (!results) throw new Error('HOLDOUT_PROJECT_MISSING');
    const ranked = results.map(item => {
      const label = labels.get(item.id);
      if (item.projectId !== project || !label || label.project !== name) throw new Error('HOLDOUT_PROJECT_LEAK');
      return label.label;
    });
    return { id, project: name, ranked, ...retrievalMetrics(ranked, relevant, k), elapsedMs };
  });
  const average = Object.fromEntries((['recall', 'reciprocalRank', 'ndcg'] as const)
    .map(metric => [metric, Number((cases.reduce((sum, item) => sum + item[metric], 0) / cases.length).toFixed(4))]));
  return { dataset: dataset.version, datasetSha256: createHash('sha256').update(JSON.stringify(dataset)).digest('hex'),
    evidence: 'synthetic-sqlite-lexical' as const, k, projects: projects.size, memories: labels.size, queries: cases.length,
    average, cases };
}
