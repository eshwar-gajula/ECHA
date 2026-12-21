import { createHash } from 'node:crypto';
import { RemoteResearchStore } from '../../src/remote-research-store.js';
import type { Store } from '../../src/storage.js';
import { researchRetrievalHoldout as dataset } from './research-retrieval-holdout-v1.js';
import { retrievalMetrics } from './retrieval-metrics.js';

const hash = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

/** Exercise the real saved-source search and hash-bound reads in isolated projects.
 * Call only with a dedicated evaluation store. No external requests are made. */
export function evaluateResearchRetrievalHoldout(store: Store, k = 4) {
  if (!Number.isSafeInteger(k) || k < 1 || k > 12) throw new Error('INVALID_HOLDOUT_K');
  const remote = new RemoteResearchStore(store), projects = new Map<string, string>();
  const labels = new Map<string, { label: string; project: string; sha256: string }>();
  const owners = new Map<string, string>();
  for (const [name, documents] of Object.entries(dataset.projects)) {
    const project = store.createProject(`Synthetic research ${name}`);
    projects.set(name, project.id);
    const policy = store.getProjectPrivacyPolicy(project.id)!;
    const cloud = store.setProjectPrivacyPolicy(project.id, policy.revision, 'cloud-assisted');
    for (const [index, [label, title, text]] of documents.entries()) {
      if (!label || !title || !text || owners.has(label)) throw new Error('INVALID_HOLDOUT_LABEL');
      const sha256 = hash(text);
      const saved = remote.save(project.id, { url: `https://research.example.org/${name}/${label}`, title, text, sha256,
        fetchedAt: new Date(Date.UTC(2025, 0, index + 1)).toISOString(), modifiedAt: null, publishedAt: null, excerpts: [] }, cloud.revision);
      labels.set(saved.sourceId, { label, project: name, sha256 }); owners.set(label, name);
    }
  }
  const cases = dataset.queries.map(([id, name, query, relevant]) => {
    const project = projects.get(name);
    if (!project || !relevant.length || relevant.some(label => owners.get(label) !== name)) throw new Error('INVALID_HOLDOUT_JUDGMENT');
    const hits = remote.search(project, query, k);
    const ranked = hits.map(hit => {
      const source = labels.get(hit.sourceId);
      if (!source || source.project !== name || source.sha256 !== hit.sha256) throw new Error('HOLDOUT_PROJECT_LEAK');
      if (!remote.read(project, hit.sourceId, hit.sha256, hit.startLine, hit.endLine)) throw new Error('HOLDOUT_CITATION_INVALID');
      return source.label;
    });
    return { id, project: name, ranked, ...retrievalMetrics(ranked, relevant, k) };
  });
  let negativeChecks = 0;
  for (const [, name, query] of dataset.negatives) {
    const project = projects.get(name);
    if (!project || remote.search(project, query, k).length) throw new Error('HOLDOUT_NEGATIVE_FAILED');
    negativeChecks++;
  }
  for (const [sourceId, source] of labels) {
    const owner = projects.get(source.project)!;
    const other = [...projects.values()].find(id => id !== owner);
    if (!other || remote.read(other, sourceId, source.sha256) || remote.read(owner, sourceId, '0'.repeat(64)))
      throw new Error('HOLDOUT_PRIVACY_FAILED');
    negativeChecks += 2;
  }
  // Corrupt one isolated snapshot after scoring. Hash verification must fail
  // for both direct citation reads and search results.
  const [corruptId, corrupt] = labels.entries().next().value!;
  const corruptProject = projects.get(corrupt.project)!;
  store.db.prepare('UPDATE remote_research_sources SET content=? WHERE project_id=? AND id=?')
    .run('Corrupted synthetic snapshot.', corruptProject, Number(corruptId));
  if (remote.read(corruptProject, corruptId, corrupt.sha256) ||
      remote.search(corruptProject, 'orchard irrigation', k).some(hit => hit.sourceId === corruptId))
    throw new Error('HOLDOUT_HASH_FAILED');
  negativeChecks += 2;
  const average = Object.fromEntries((['recall', 'reciprocalRank', 'ndcg'] as const).map(metric =>
    [metric, Number((cases.reduce((sum, item) => sum + item[metric], 0) / cases.length).toFixed(4))]));
  return { dataset: dataset.version, datasetSha256: hash(JSON.stringify(dataset)), evidence: 'synthetic-sqlite-saved-research' as const,
    k, projects: projects.size, sources: labels.size, queries: cases.length, negativeChecks, average, cases };
}
