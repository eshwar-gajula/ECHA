import { MODEL_QUALITY_HOLDOUT } from './model-quality-evaluation.js';
import { createHash } from 'node:crypto';
import { isQualityRunIdentity, type QualityRunIdentity } from './quality-run-identity.js';

type QualityResult = { id: string; kind: 'chat' | 'structured' | 'tool'; correct: boolean; outcome: 'scored' | 'timeout' | 'error'; elapsedMs: number };
type RetrievalResult = { id: string; recallAtK: number; reciprocalRank: number; ndcgAtK: number };
export type QualityReport = { schemaVersion: 1; datasetVersion: string; datasetSha256: string;
  evidence: 'controlled-fixture' | 'live-local-ollama'; accuracy: number; results: QualityResult[];
  retrieval: RetrievalResult[]; retrievalEvidence: 'synthetic-local-index'; runIdentity?: QualityRunIdentity };

/** Validate reports loaded from disk before comparing them. All case IDs and
 * kinds must match the current versioned holdout, including retrieval cases. */
export function validateModelQualityReport(value: unknown): QualityReport {
  const fail = (): never => { throw new Error('INVALID_MODEL_QUALITY_REPORT'); };
  const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  const unit = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1 + 1e-12;
  if (!object(value) || value.schemaVersion !== 1 || value.datasetVersion !== MODEL_QUALITY_HOLDOUT.version ||
      value.datasetSha256 !== createHash('sha256').update(JSON.stringify(MODEL_QUALITY_HOLDOUT)).digest('hex') ||
      (value.evidence !== 'controlled-fixture' && value.evidence !== 'live-local-ollama') || value.retrievalEvidence !== 'synthetic-local-index' ||
      (value.runIdentity !== undefined && !isQualityRunIdentity(value.runIdentity)) ||
      !unit(value.accuracy) || !Array.isArray(value.results) || value.results.length !== MODEL_QUALITY_HOLDOUT.cases.length ||
      !Array.isArray(value.retrieval) || value.retrieval.length !== MODEL_QUALITY_HOLDOUT.retrieval.length) return fail();
  const ids = new Set<string>();
  for (const item of value.results) {
    if (!object(item) || typeof item.id !== 'string' || ids.has(item.id) ||
        !MODEL_QUALITY_HOLDOUT.cases.some(c => c.id === item.id && c.kind === item.kind) || typeof item.correct !== 'boolean' ||
        (item.outcome !== 'scored' && item.outcome !== 'timeout' && item.outcome !== 'error') || (item.outcome !== 'scored' && item.correct) ||
        typeof item.elapsedMs !== 'number' || !Number.isFinite(item.elapsedMs) || item.elapsedMs < 0) return fail();
    ids.add(item.id);
  }
  if (Math.abs(value.accuracy - value.results.filter(item => object(item) && item.correct).length / ids.size) > 1e-12) return fail();
  ids.clear();
  for (const item of value.retrieval) {
    if (!object(item) || typeof item.id !== 'string' || ids.has(item.id) || !MODEL_QUALITY_HOLDOUT.retrieval.some(c => c.id === item.id) ||
        !unit(item.recallAtK) || !unit(item.reciprocalRank) || !unit(item.ndcgAtK)) return fail();
    ids.add(item.id);
  }
  return value as QualityReport;
}

/** Compare only like-for-like evidence. Latency is descriptive and uses both
 * relative and absolute tolerance to avoid noise on short requests. */
export function compareModelQualityReports(before: unknown, after: unknown, latencyIncrease = 0.5, latencySlackMs = 100) {
  const baseline = validateModelQualityReport(before), candidate = validateModelQualityReport(after);
  if (baseline.datasetSha256 !== candidate.datasetSha256 || baseline.evidence !== candidate.evidence ||
      !Number.isFinite(latencyIncrease) || latencyIncrease < 0 || !Number.isFinite(latencySlackMs) || latencySlackMs < 0) {
    throw new Error('INCOMPATIBLE_MODEL_QUALITY_REPORTS');
  }
  const left = baseline.runIdentity, right = candidate.runIdentity;
  if (!!left !== !!right || (baseline.evidence === 'live-local-ollama' && (!left || !right))) {
    throw new Error('QUALITY_RUN_IDENTITY_REQUIRED');
  }
  if (left && right && (['platform', 'arch', 'osRelease', 'node', 'cpuModelSha256', 'logicalCpus', 'memoryGiB'] as const)
    .some(key => left.environment[key] !== right.environment[key])) throw new Error('INCOMPATIBLE_QUALITY_ENVIRONMENT');
  const results = candidate.results.map(item => {
    const previous = baseline.results.find(row => row.id === item.id)!;
    const regressions: string[] = [];
    if (previous.correct && !item.correct) regressions.push('correctness');
    if (previous.outcome === 'scored' && item.outcome !== 'scored') regressions.push('reliability');
    if (item.elapsedMs > previous.elapsedMs * (1 + latencyIncrease) + latencySlackMs) regressions.push('latency');
    return { id: item.id, regressions };
  });
  const retrieval = candidate.retrieval.map(item => {
    const previous = baseline.retrieval.find(row => row.id === item.id)!;
    const regressions = (['recallAtK', 'reciprocalRank', 'ndcgAtK'] as const).filter(key => item[key] + 1e-12 < previous[key]);
    return { id: item.id, regressions };
  });
  return { schemaVersion: 1 as const, evidence: candidate.evidence, datasetSha256: candidate.datasetSha256,
    identity: left && right ? { baselineModel: left.model, candidateModel: right.model,
      modelWeightsVerified: !!left.modelWeightsSha256 && !!right.modelWeightsSha256, environmentMatched: true } : null,
    passed: [...results, ...retrieval].every(item => !item.regressions.length), results, retrieval };
}
