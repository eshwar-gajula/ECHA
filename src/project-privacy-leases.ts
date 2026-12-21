type Policy = { privacy: string; revision: number };

/** Revoke in-flight cloud work when any gateway changes the project policy. */
export class ProjectPrivacyLeases {
  private readonly active = new Map<AbortController, { projectId: string; revision: number; release: () => void }>();
  private readonly timer: ReturnType<typeof setInterval>;
  private disposed = false;
  constructor(private readonly policy: (projectId: string) => Policy | undefined, intervalMs = 1000) {
    this.timer = setInterval(() => this.reconcile(), intervalMs);
    this.timer.unref();
  }

  acquire(projectId: string | undefined, parent: AbortSignal) {
    if (!projectId) return { signal: parent, release: () => {}, check: () => parent.throwIfAborted() };
    const controller = new AbortController();
    const initial = this.policy(projectId);
    const release = () => {
      parent.removeEventListener('abort', abortParent);
      controller.signal.removeEventListener('abort', release);
      this.active.delete(controller);
    };
    const abortParent = () => controller.abort(parent.reason);
    const check = () => {
      if (!controller.signal.aborted && !this.allowed(projectId, initial?.revision)) {
        controller.abort(new Error('PROJECT_PRIVACY_RESTRICTED'));
      }
      controller.signal.throwIfAborted();
    };
    this.active.set(controller, { projectId, revision: initial?.revision ?? -1, release });
    controller.signal.addEventListener('abort', release, { once: true });
    parent.addEventListener('abort', abortParent, { once: true });
    if (parent.aborted) abortParent();
    else { try { check(); } catch { /* Return an already revoked lease. */ } }
    return { signal: controller.signal, release, check };
  }

  private allowed(projectId: string, revision: number | undefined): boolean {
    const policy = this.disposed ? undefined : this.policy(projectId);
    return policy?.privacy === 'cloud-assisted' && policy.revision === revision;
  }

  reconcile(projectId?: string): void {
    for (const [controller, lease] of this.active) {
      if ((!projectId || lease.projectId === projectId) && !this.allowed(lease.projectId, lease.revision)) {
        controller.abort(new Error('PROJECT_PRIVACY_RESTRICTED'));
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    clearInterval(this.timer);
    this.reconcile();
  }
}
