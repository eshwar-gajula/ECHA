/** Bounds cloud credential issuance without storing credentials or audio. */
export class RealtimeIssuanceBudget {
  private readonly projects = new Map<string, number[]>();
  private readonly active = new Map<string, { until: number }>();
  private global: number[] = [];

  constructor(private readonly now: () => number = Date.now, private readonly windowMs = 60_000,
    private readonly perProject = 6, private readonly total = 24, private readonly concurrent = 4) {}

  acquire(projectId: string): { release: () => void } | { retryAfter: number } {
    const now = this.now(), cutoff = now - this.windowMs;
    for (const [id, lease] of this.active) if (lease.until <= now) this.active.delete(id);
    this.global = this.global.filter(at => at > cutoff);
    for (const [id, times] of this.projects) {
      const recent = times.filter(at => at > cutoff);
      if (recent.length) this.projects.set(id, recent); else this.projects.delete(id);
    }
    const times = this.projects.get(projectId) ?? [];
    const retry = (at: number | undefined) => Math.max(1, Math.ceil(((at ?? now) + this.windowMs - now) / 1000));
    if (this.active.has(projectId) || this.active.size >= this.concurrent) return { retryAfter: 1 };
    if (times.length >= this.perProject) return { retryAfter: retry(times[0]) };
    if (this.global.length >= this.total) return { retryAfter: retry(this.global[0]) };
    const lease = { until: now + this.windowMs };
    this.projects.set(projectId, [...times, now]); this.global.push(now); this.active.set(projectId, lease);
    let released = false;
    return { release: () => { if (!released) { released = true; if (this.active.get(projectId) === lease) this.active.delete(projectId); } } };
  }
}
