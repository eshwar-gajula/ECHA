/** Bounded, process-local observations. No prompts, responses or credentials are retained. */
export type ObservedRoute = { providerId: string; modelId: string };
type Observation = { count: number; elapsedMs: number; failureRate: number; updatedAt: number };
export type ObservedRouteSummary = { providerId: string; modelId: string; workload: string; count: number;
  elapsedMs: number; failureRate: number; ageMs: number };

export class ObservedModelRouting {
  private readonly observations = new Map<string, Observation>();
  constructor(private readonly now: () => number = () => performance.now()) {}
  private key(route: ObservedRoute, workload: string) { return JSON.stringify([workload, route.providerId, route.modelId]); }
  private get(route: ObservedRoute, workload: string): Observation | undefined {
    const key = this.key(route, workload), sample = this.observations.get(key);
    if (sample && this.now() - sample.updatedAt > 15 * 60_000) { this.observations.delete(key); return undefined; }
    return sample;
  }
  start(route: ObservedRoute, workload: string): (outcome: 'success' | 'failure' | 'ignored' | 'first-byte') => void {
    const started = this.now(); let finished = false, firstByteMs: number | undefined;
    return outcome => {
      if (finished) return;
      if (outcome === 'first-byte') {
        firstByteMs ??= Math.max(1, Math.min(300_000, this.now() - started));
        return;
      }
      finished = true;
      if (outcome === 'ignored') return;
      const elapsed = firstByteMs ?? Math.max(1, Math.min(300_000, this.now() - started));
      if (!Number.isFinite(elapsed)) return;
      const key = this.key(route, workload), previous = this.get(route, workload);
      const sample = { count: Math.min(1000, (previous?.count ?? 0) + 1),
        elapsedMs: previous ? previous.elapsedMs * 0.7 + elapsed * 0.3 : elapsed,
        failureRate: previous ? previous.failureRate * 0.7 + Number(outcome === 'failure') * 0.3 : Number(outcome === 'failure'),
        updatedAt: this.now() };
      this.observations.delete(key); this.observations.set(key, sample);
      if (this.observations.size > 256) this.observations.delete(this.observations.keys().next().value!);
    };
  }
  /** Reorder only observed slots, leaving cold routes in their existing positions. */
  rank<T>(routes: readonly T[], workload: string, identity: (route: T) => ObservedRoute): T[] {
    const measured = routes.map(route => ({ route, sample: this.get(identity(route), workload) }));
    const ranked = measured.filter(item => item.sample && item.sample.count >= 3)
      .sort((a, b) => this.score(a.sample!) - this.score(b.sample!));
    let index = 0;
    return measured.map(item => item.sample && item.sample.count >= 3 ? ranked[index++]!.route : item.route);
  }
  private score(sample: Observation) { return sample.elapsedMs + sample.failureRate * 30_000; }

  /** Return recent aggregate measurements only, without request content. */
  summaries(allowedProviders: ReadonlySet<string>): ObservedRouteSummary[] {
    const now = this.now(), result: ObservedRouteSummary[] = [];
    for (const [key, sample] of this.observations) {
      const ageMs = Math.max(0, now - sample.updatedAt);
      if (ageMs > 15 * 60_000) { this.observations.delete(key); continue; }
      const [workload, providerId, modelId] = JSON.parse(key) as [string, string, string];
      if (!allowedProviders.has(providerId)) continue;
      const [operation, capabilities, effort] = JSON.parse(workload) as [string, string[], string | null];
      result.push({ providerId, modelId, workload: `${operation} (${capabilities.join(', ')}${effort ? `: ${effort}` : ''})`,
        count: sample.count, elapsedMs: Math.round(sample.elapsedMs), failureRate: Math.round(sample.failureRate * 1000) / 1000,
        ageMs: Math.round(ageMs) });
    }
    return result;
  }
}
