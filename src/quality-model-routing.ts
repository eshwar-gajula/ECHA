import { createHash } from 'node:crypto';
import { AGENT_EVALUATION_DATASET } from './agent-evaluation-dataset.js';
import { isJsonObject } from './json-schema.js';

const datasetDigest = createHash('sha256').update(JSON.stringify(AGENT_EVALUATION_DATASET)).digest('hex');
const maxAgeMs = 7 * 24 * 60 * 60_000;
type Evidence = { origin: string; model: string; digest: string; evaluatedAt: number; correct: number };
type QualityRoute = { id: string; providerId: string; localModelDigest?: string };

/** Opt-in, operator-supplied reports. JSON alone is not proof of authenticity;
 * callers must obtain reports from a trusted operator-controlled source. */
export class QualityModelRouting {
  private readonly evidence = new Map<string, Evidence>();
  constructor(private readonly now: () => number = Date.now) {}

  replace(reports: readonly unknown[]): void {
    if (!Array.isArray(reports) || reports.length > 64) throw new Error('INVALID_QUALITY_REPORTS');
    const next = new Map<string, Evidence>();
    const ids = new Set(AGENT_EVALUATION_DATASET.cases.map(item => item.id));
    for (const report of reports) {
      if (!isJsonObject(report) || report.schemaVersion !== 1 || report.evidence !== 'live' ||
          report.datasetVersion !== AGENT_EVALUATION_DATASET.version || report.datasetSha256 !== datasetDigest ||
          !isJsonObject(report.localIdentity) || !Array.isArray(report.results) || report.results.length !== ids.size) throw new Error('INVALID_QUALITY_REPORTS');
      const identity = report.localIdentity;
      if (typeof identity.modelId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/u.test(identity.modelId) ||
          /(?:^|[:-])cloud$/iu.test(identity.modelId) || report.adapter !== `ollama:${identity.modelId}` ||
          typeof identity.modelDigest !== 'string' || !/^[a-f0-9]{64}$/u.test(identity.modelDigest) ||
          typeof identity.endpointOrigin !== 'string' || typeof identity.evaluatedAt !== 'string') throw new Error('INVALID_QUALITY_REPORTS');
      let origin: URL;
      try { origin = new URL(identity.endpointOrigin); } catch { throw new Error('INVALID_QUALITY_REPORTS'); }
      const evaluatedAt = Date.parse(identity.evaluatedAt), now = this.now();
      if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || !origin.port || origin.origin !== identity.endpointOrigin ||
          !Number.isFinite(evaluatedAt) || new Date(evaluatedAt).toISOString() !== identity.evaluatedAt ||
          evaluatedAt > now || now - evaluatedAt > maxAgeMs) throw new Error('INVALID_QUALITY_REPORTS');
      const seen = new Set<string>(); let correct = 0;
      for (const result of report.results) {
        if (!isJsonObject(result) || typeof result.id !== 'string' || !ids.has(result.id) || seen.has(result.id) ||
            typeof result.correct !== 'boolean' || typeof result.completed !== 'boolean' || result.error !== false || result.timedOut !== false ||
            !Number.isSafeInteger(result.unnecessaryActions) || Number(result.unnecessaryActions) < 0 || !Array.isArray(result.reasons) ||
            result.correct && (!result.completed || result.unnecessaryActions !== 0 || result.reasons.length !== 0)) throw new Error('INVALID_QUALITY_REPORTS');
        seen.add(result.id); if (result.correct) correct++;
      }
      const key = JSON.stringify([origin.origin, identity.modelId]);
      if (next.has(key)) throw new Error('INVALID_QUALITY_REPORTS');
      next.set(key, { origin: origin.origin, model: identity.modelId, digest: identity.modelDigest, evaluatedAt, correct });
    }
    this.evidence.clear(); for (const [key, value] of next) this.evidence.set(key, value);
  }

  /** Only reorder slots with current, matching evidence. Unmeasured routes stay put. */
  rank<T>(routes: readonly T[], identity: (route: T) => { model: QualityRoute; origin?: string }): T[] {
    const measured = routes.map(route => {
      const { model, origin } = identity(route);
      const report = origin ? this.evidence.get(JSON.stringify([origin, model.id])) : undefined;
      return { route, score: report && report.digest === model.localModelDigest && this.now() >= report.evaluatedAt &&
        this.now() - report.evaluatedAt <= maxAgeMs ? report.correct : undefined };
    });
    const ranked = measured.filter(item => item.score !== undefined).sort((a, b) => b.score! - a.score!);
    let index = 0;
    return measured.map(item => item.score === undefined ? item.route : ranked[index++]!.route);
  }
}
