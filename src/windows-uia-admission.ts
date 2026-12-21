/** Bounded admission for native workers. Emergency stop and revocation do not use this gate. */
export type WindowsUiaAdmissionLimits = {
  windowMs: number;
  projectStarts: number;
  globalStarts: number;
  projectConcurrent: number;
  globalConcurrent: number;
};

const defaults: WindowsUiaAdmissionLimits = {
  windowMs: 60_000, projectStarts: 30, globalStarts: 120, projectConcurrent: 2, globalConcurrent: 4,
};

export class WindowsUiaAdmission {
  private readonly starts: Array<{ projectId: string; at: number }> = [];
  private readonly active = new Map<string, number>();
  private activeTotal = 0;
  private lastTime = -Infinity;
  private readonly limits: WindowsUiaAdmissionLimits;

  constructor(private readonly now: () => number, limits: WindowsUiaAdmissionLimits = defaults) {
    if (Object.values(limits).some(value => !Number.isSafeInteger(value) || value < 1)) {
      throw new RangeError('Invalid Windows UI Automation admission limits');
    }
    this.limits = { ...limits };
  }

  /** Return an idempotent release function, or null when capacity is exhausted. */
  acquire(projectId: string): (() => void) | null {
    // Clamp backwards clock changes so they cannot reset the window early.
    const observed = this.now();
    if (!Number.isFinite(observed)) return null;
    const at = this.lastTime = Math.max(this.lastTime, observed);
    const cutoff = at - this.limits.windowMs;
    while (this.starts[0] && this.starts[0].at <= cutoff) this.starts.shift();
    const projectActive = this.active.get(projectId) ?? 0;
    if (this.activeTotal >= this.limits.globalConcurrent || projectActive >= this.limits.projectConcurrent ||
        this.starts.length >= this.limits.globalStarts ||
        this.starts.filter(start => start.projectId === projectId).length >= this.limits.projectStarts) return null;
    this.starts.push({ projectId, at });
    this.active.set(projectId, projectActive + 1);
    this.activeTotal++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.activeTotal--;
      const remaining = (this.active.get(projectId) ?? 1) - 1;
      if (remaining === 0) this.active.delete(projectId);
      else this.active.set(projectId, remaining);
    };
  }
}
